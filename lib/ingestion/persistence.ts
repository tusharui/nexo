import { prisma } from "@/lib/db";
import { Prisma } from "@/lib/generated/prisma/client";
import {
  canStartAttempt,
  isDeletionStatus,
  isValidTransition,
} from "@/lib/ingestion/lifecycle";
import type {
  IngestionDocument,
  ProcessingEventInput,
} from "@/lib/ingestion/types";

export type AttemptClaim =
  | { outcome: "claimed"; document: IngestionDocument }
  | { outcome: "skipped"; documentId: string; reason: string }
  | { outcome: "conflict"; documentId: string }
  | { outcome: "cancelled"; documentId: string }
  | { outcome: "not_found"; documentId: string };

const documentSelect = {
  id: true,
  jobId: true,
  contentHash: true,
  status: true,
  storageKey: true,
  storageUrl: true,
  uploadedBy: true,
  attemptCount: true,
  retryCount: true,
  totalChunks: true,
  indexedChunks: true,
  knowledgeBase: { select: { id: true, organizationId: true } },
} as const;

type SelectedDocument = Prisma.DocumentGetPayload<{ select: typeof documentSelect }>;

function toIngestionDocument(document: SelectedDocument): IngestionDocument {
  return {
    id: document.id,
    jobId: document.jobId,
    organizationId: document.knowledgeBase.organizationId,
    knowledgeBaseId: document.knowledgeBase.id,
    uploadedBy: document.uploadedBy,
    status: document.status,
    storageKey: document.storageKey,
    storageUrl: document.storageUrl,
    contentHash: document.contentHash,
    attemptCount: document.attemptCount,
    retryCount: document.retryCount,
    totalChunks: document.totalChunks,
    indexedChunks: document.indexedChunks,
  };
}

export async function getIngestionDocument(
  documentId: string,
): Promise<IngestionDocument | null> {
  const document = await prisma.document.findUnique({
    where: { id: documentId },
    select: documentSelect,
  });
  return document ? toIngestionDocument(document) : null;
}

export async function beginIngestionAttempt(
  documentId: string,
  jobId: string,
  expectedAttemptCount: number | null,
): Promise<AttemptClaim> {
  return prisma.$transaction(async (tx) => {
    const document = await tx.document.findUnique({
      where: { id: documentId },
      select: documentSelect,
    });
    if (!document) return { outcome: "not_found", documentId };
    if (isDeletionStatus(document.status)) {
      return { outcome: "cancelled", documentId };
    }
    if (
      expectedAttemptCount !== null &&
      document.attemptCount !== expectedAttemptCount
    ) {
      return { outcome: "conflict", documentId };
    }
    if (!canStartAttempt(document.status)) {
      return { outcome: "skipped", documentId, reason: document.status };
    }
    if (!isValidTransition(document.status, "PROCESSING")) {
      return { outcome: "skipped", documentId, reason: "invalid_transition" };
    }

    const claimed = await tx.document.updateMany({
      where: {
        id: documentId,
        attemptCount: document.attemptCount,
        status: { notIn: ["DELETING", "DELETED"] },
      },
      data: {
        status: "PROCESSING",
        jobId,
        attemptCount: { increment: 1 },
        processingStartedAt: null,
        processingCompletedAt: null,
        durationMs: null,
        failureReason: null,
        nextAttemptAt: null,
        errorMessage: null,
        indexingError: null,
      },
    });
    if (claimed.count === 0) return { outcome: "conflict", documentId };

    const updated = await tx.document.findUnique({
      where: { id: documentId },
      select: documentSelect,
    });
    if (!updated) return { outcome: "conflict", documentId };
    return { outcome: "claimed", document: toIngestionDocument(updated) };
  });
}

export interface FinalizeAttemptInput {
  documentId: string;
  attemptCount: number;
  status: string;
  failureReason?: string | null;
  retryCount?: number;
  nextAttemptAt?: Date | null;
  chunkCount?: number;
  vectorCount?: number;
  durationMs?: number;
  completedAt?: Date;
}

export async function finalizeIngestionAttempt(
  input: FinalizeAttemptInput,
): Promise<boolean> {
  const result = await prisma.document.updateMany({
    where: {
      id: input.documentId,
      attemptCount: input.attemptCount,
      status: { notIn: ["DELETING", "DELETED"] },
    },
    data: {
      status: input.status as never,
      failureReason: input.failureReason ?? null,
      ...(input.retryCount !== undefined ? { retryCount: input.retryCount } : {}),
      ...(input.nextAttemptAt !== undefined
        ? { nextAttemptAt: input.nextAttemptAt }
        : {}),
      ...(input.chunkCount !== undefined ? { totalChunks: input.chunkCount } : {}),
      ...(input.vectorCount !== undefined
        ? { indexedChunks: input.vectorCount }
        : {}),
      ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
      ...(input.completedAt !== undefined
        ? { processingCompletedAt: input.completedAt }
        : {}),
    },
  });
  return result.count > 0;
}

export async function setContentHash(
  documentId: string,
  attemptCount: number,
  contentHash: string,
): Promise<boolean> {
  const document = await prisma.document.findUnique({
    where: { id: documentId },
    select: { knowledgeBaseId: true, uploadedBy: true },
  });
  if (!document) return false;

  // The dedupe key covers (knowledgeBaseId, uploadedBy, contentHash). If the
  // same file was already uploaded, keep this copy's hash unset so multiple
  // documents with identical content can still be processed independently.
  const duplicate = await prisma.document.findFirst({
    where: {
      knowledgeBaseId: document.knowledgeBaseId,
      uploadedBy: document.uploadedBy,
      contentHash,
      id: { not: documentId },
      status: { notIn: ["DELETING", "DELETED"] },
    },
    select: { id: true },
  });
  if (duplicate) return true;

  try {
    const result = await prisma.document.updateMany({
      where: {
        id: documentId,
        attemptCount,
        status: { notIn: ["DELETING", "DELETED"] },
      },
      data: { contentHash },
    });
    return result.count > 0;
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return true;
    }
    throw error;
  }
}

export async function findDuplicateDocument(params: {
  documentId: string;
  knowledgeBaseId: string;
  uploadedBy: string;
  contentHash: string;
}): Promise<string | null> {
  const duplicate = await prisma.document.findFirst({
    where: {
      knowledgeBaseId: params.knowledgeBaseId,
      uploadedBy: params.uploadedBy,
      contentHash: params.contentHash,
      id: { not: params.documentId },
      status: { notIn: ["DELETING", "DELETED"] },
    },
    select: { id: true },
  });
  return duplicate?.id ?? null;
}

export async function recordProcessingEvent(
  event: ProcessingEventInput,
): Promise<void> {
  await prisma.documentProcessingEvent.create({
    data: {
      documentId: event.documentId,
      jobId: event.jobId,
      stage: event.stage.slice(0, 64),
      status: event.status.slice(0, 64),
      attempt: event.attempt,
      message: event.message?.slice(0, 2000) ?? null,
      chunkCount: event.chunkCount ?? null,
      vectorCount: event.vectorCount ?? null,
      durationMs: event.durationMs ?? null,
    },
  });
}

export async function listProcessingEvents(
  documentId: string,
  limit = 50,
): Promise<ProcessingEventInput[]> {
  const events = await prisma.documentProcessingEvent.findMany({
    where: { documentId },
    orderBy: { createdAt: "desc" },
    take: Math.min(Math.max(limit, 1), 100),
  });
  return events.map((event) => ({
    documentId: event.documentId,
    jobId: event.jobId,
    stage: event.stage,
    status: event.status,
    attempt: event.attempt,
    message: event.message,
    chunkCount: event.chunkCount,
    vectorCount: event.vectorCount,
    durationMs: event.durationMs,
  }));
}

export async function findStaleIngestionDocuments(
  staleMs: number,
  limit: number,
): Promise<IngestionDocument[]> {
  const cutoff = new Date(Date.now() - staleMs);
  const documents = await prisma.document.findMany({
    where: {
      status: {
        in: [
          "PROCESSING",
          "EXTRACTED",
          "CHUNKING",
          "CHUNKED",
          "EMBEDDING",
          "EMBEDDED",
          "INDEXING",
        ],
      },
      updatedAt: { lt: cutoff },
    },
    take: limit,
    select: documentSelect,
  });
  return documents.map(toIngestionDocument);
}

export async function findUnqueuedDocuments(
  limit: number,
): Promise<IngestionDocument[]> {
  const documents = await prisma.document.findMany({
    where: {
      status: { in: ["PENDING", "UPLOADED", "QUEUED"] },
      storageUrl: { not: null },
      outbox: null,
    },
    take: limit,
    select: documentSelect,
  });
  return documents.map(toIngestionDocument);
}

export async function requeueStaleDocument(
  documentId: string,
  attemptCount: number,
): Promise<boolean> {
  const result = await prisma.document.updateMany({
    where: { id: documentId, attemptCount },
    data: {
      status: "QUEUED",
      failureReason: "Ingestion attempt was interrupted",
      processingStartedAt: null,
      nextAttemptAt: new Date(),
      updatedAt: new Date(),
    },
  });
  return result.count > 0;
}
