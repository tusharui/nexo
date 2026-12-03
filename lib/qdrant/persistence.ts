import { prisma } from "@/lib/db";
import { requireMembership } from "@/lib/db/access";
import type { QdrantLookupDocument } from "@/lib/qdrant/types";

const STALE_INDEXING_MS = 10 * 60 * 1000;

export type IndexClaimOutcome =
  | { outcome: "claimed"; documentId: string }
  | { outcome: "in_progress"; documentId: string }
  | { outcome: "not_found"; documentId: string }
  | { outcome: "not_ready"; documentId: string };

export async function lookupDocumentForIndexing(
  documentId: string,
): Promise<QdrantLookupDocument | null> {
  const document = await prisma.document.findUnique({
    where: { id: documentId },
    select: {
      id: true,
      uploadedBy: true,
      status: true,
      originalFilename: true,
      knowledgeBase: { select: { id: true, organizationId: true } },
      chunks: {
        orderBy: { chunkIndex: "asc" },
        select: {
          id: true,
          chunkIndex: true,
          content: true,
          pageNumber: true,
          metadata: true,
          embedding: {
            select: {
              model: true,
              dimensions: true,
              status: true,
              contentHash: true,
            },
          },
        },
      },
    },
  });

  if (!document) return null;
  return {
    id: document.id,
    organizationId: document.knowledgeBase.organizationId,
    knowledgeBaseId: document.knowledgeBase.id,
    filename: document.originalFilename,
    uploadedBy: document.uploadedBy,
    status: document.status,
    chunks: document.chunks.map((chunk) => ({
      id: chunk.id,
      chunkIndex: chunk.chunkIndex,
      content: chunk.content,
      pageNumber: chunk.pageNumber,
      metadata: chunk.metadata,
      embedding: chunk.embedding,
    })),
  };
}

export async function claimDocumentForIndexing(
  documentId: string,
): Promise<IndexClaimOutcome> {
  const now = new Date();
  const allowedStatuses = ["CHUNKED", "EMBEDDED", "INDEXED", "FAILED", "PROCESSING"];

  return prisma.$transaction(async (tx) => {
    const document = await tx.document.findUnique({
      where: { id: documentId },
      select: { status: true, processingStartedAt: true },
    });
    if (!document) {
      return { outcome: "not_found" as const, documentId };
    }
    if (!allowedStatuses.includes(document.status)) {
      return { outcome: "not_ready" as const, documentId };
    }

    if (
      document.status === "INDEXING" &&
      document.processingStartedAt &&
      now.getTime() - document.processingStartedAt.getTime() < STALE_INDEXING_MS
    ) {
      return { outcome: "in_progress" as const, documentId };
    }

    await tx.document.update({
      where: { id: documentId },
      data: {
        status: "INDEXING",
        processingStartedAt: now,
        indexingError: null,
      },
    });
    return { outcome: "claimed" as const, documentId };
  });
}

export async function persistIndexingSuccess(
  documentId: string,
  indexedCount: number,
): Promise<void> {
  await prisma.document.update({
    where: { id: documentId },
    data: {
      status: "INDEXED",
      indexedChunks: indexedCount,
      indexedAt: new Date(),
      indexingError: null,
      processingStartedAt: null,
    },
  });
}

export async function failDocumentForIndexing(
  documentId: string,
  message: string,
  indexedCount?: number,
): Promise<void> {
  await prisma.document.update({
    where: { id: documentId },
    data: {
      status: "FAILED",
      indexingError: message.slice(0, 2000),
      processingStartedAt: null,
      ...(indexedCount !== undefined ? { indexedChunks: indexedCount } : {}),
    },
  });
}

export async function markDocumentIndexDeleted(documentId: string): Promise<void> {
  await prisma.document.update({
    where: { id: documentId },
    data: {
      status: "EMBEDDED",
      indexedChunks: 0,
      indexedAt: null,
      indexingError: null,
      processingStartedAt: null,
    },
  });
}

export async function getDocumentIndexForMember(
  organizationId: string,
  userId: string,
  documentId: string,
) {
  await requireMembership(organizationId, userId);
  return prisma.document.findFirst({
    where: { id: documentId, knowledgeBase: { organizationId } },
    select: {
      id: true,
      status: true,
      totalChunks: true,
      indexedChunks: true,
      indexedAt: true,
      indexingError: true,
    },
  });
}
