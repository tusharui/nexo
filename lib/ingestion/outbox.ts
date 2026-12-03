import { prisma } from "@/lib/db";
import { buildIngestionEventId, buildJobId } from "@/lib/ingestion/ids";
import { isDeletionStatus } from "@/lib/ingestion/lifecycle";
import type { Prisma } from "@/lib/generated/prisma/client";

export const INGESTION_EVENT_NAME = "document/ingest.requested";

export interface IngestionEventData {
  documentId: string;
  organizationId: string;
  knowledgeBaseId: string;
  userId: string;
  contentHash?: string | null;
  force?: boolean;
}

export interface IngestionEventSender {
  send(params: { eventId: string; data: IngestionEventData }): Promise<void>;
}

export interface PublishResult {
  published: number;
  failed: number;
  claimed: number;
}

export function ingestEventData(data: IngestionEventData): IngestionEventData {
  return {
    ...data,
    contentHash: data.contentHash ?? null,
    force: data.force ?? false,
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 500) : "Unknown error";
}

export async function queueDocumentIngestion(
  data: IngestionEventData,
): Promise<{ eventId: string; queued: boolean }> {
  const eventId = buildIngestionEventId(data.documentId, data.contentHash);
  const document = await prisma.document.findUnique({
    where: { id: data.documentId },
    select: { status: true, jobId: true, contentHash: true, storageUrl: true },
  });

  if (!document || !document.storageUrl || isDeletionStatus(document.status)) {
    return { eventId, queued: false };
  }

  const result = await prisma.document.updateMany({
    where: {
      id: data.documentId,
      status: { notIn: ["DELETING", "DELETED"] },
    },
    data: {
      status: "QUEUED",
      jobId: document.jobId ?? buildJobId(data.documentId),
      failureReason: null,
      nextAttemptAt: null,
    },
  });
  if (result.count === 0) return { eventId, queued: false };

  const payload = {
    documentId: data.documentId,
    organizationId: data.organizationId,
    knowledgeBaseId: data.knowledgeBaseId,
    userId: data.userId,
    contentHash: data.contentHash ?? document.contentHash ?? null,
  } as Prisma.InputJsonValue;

  const existing = await prisma.ingestionOutbox.findUnique({
    where: { documentId: data.documentId },
    select: { eventId: true, status: true },
  });

  if (!existing) {
    await prisma.ingestionOutbox.create({
      data: {
        documentId: data.documentId,
        eventId,
        name: INGESTION_EVENT_NAME,
        payload,
      },
    });
  } else if (
    existing.eventId !== eventId ||
    existing.status === "CANCELLED" ||
    existing.status === "FAILED"
  ) {
    await prisma.ingestionOutbox.update({
      where: { documentId: data.documentId },
      data: {
        eventId,
        name: INGESTION_EVENT_NAME,
        status: "PENDING",
        attempts: 0,
        payload,
        lastError: null,
        publishedAt: null,
      },
    });
  }

  return { eventId, queued: true };
}

export async function cancelDocumentIngestion(
  documentId: string,
): Promise<void> {
  await prisma.ingestionOutbox.updateMany({
    where: { documentId, status: { not: "PUBLISHED" } },
    data: { status: "CANCELLED", lastError: "Document deletion requested" },
  });
}

async function claimOutboxRows(
  where: Prisma.IngestionOutboxWhereInput,
  limit: number,
): Promise<Array<{ id: string; eventId: string; payload: Prisma.JsonValue }>> {
  const rows = await prisma.ingestionOutbox.findMany({
    where,
    take: limit,
    orderBy: { createdAt: "asc" },
    select: { id: true, eventId: true, payload: true },
  });
  if (rows.length === 0) return [];

  const claimed = await prisma.ingestionOutbox.updateMany({
    where: { id: { in: rows.map((row) => row.id) }, status: "PENDING" },
    data: { status: "PUBLISHING", attempts: { increment: 1 } },
  });
  if (claimed.count === 0) return [];

  const claimedIds = new Set(rows.map((row) => row.id));
  const confirmed = await prisma.ingestionOutbox.findMany({
    where: { id: { in: [...claimedIds] }, status: "PUBLISHING" },
    select: { id: true, eventId: true, payload: true },
  });
  return confirmed;
}

async function publishClaimed(
  rows: Array<{ id: string; eventId: string; payload: Prisma.JsonValue }>,
  sender: IngestionEventSender,
): Promise<PublishResult> {
  let published = 0;
  let failed = 0;

  for (const row of rows) {
    try {
      const data = row.payload as unknown as IngestionEventData;
      await sender.send({ eventId: row.eventId, data });
      await prisma.ingestionOutbox.update({
        where: { id: row.id },
        data: { status: "PUBLISHED", publishedAt: new Date(), lastError: null },
      });
      published += 1;
    } catch (error) {
      await prisma.ingestionOutbox.update({
        where: { id: row.id },
        data: { status: "PENDING", lastError: errorMessage(error).slice(0, 500) },
      });
      failed += 1;
    }
  }

  return { published, failed, claimed: rows.length };
}

export async function publishPendingIngestionEvents(
  sender: IngestionEventSender,
  limit = 20,
): Promise<PublishResult> {
  await resetStalePublishing();
  const rows = await claimOutboxRows({ status: "PENDING" }, limit);
  return publishClaimed(rows, sender);
}

export async function publishDocumentIngestionEvent(
  documentId: string,
  sender: IngestionEventSender,
): Promise<PublishResult> {
  await resetStalePublishing();
  const rows = await claimOutboxRows({ documentId, status: "PENDING" }, 1);
  return publishClaimed(rows, sender);
}

async function resetStalePublishing(): Promise<void> {
  const cutoff = new Date(Date.now() - 60_000);
  await prisma.ingestionOutbox.updateMany({
    where: { status: "PUBLISHING", updatedAt: { lt: cutoff } },
    data: { status: "PENDING" },
  });
}
