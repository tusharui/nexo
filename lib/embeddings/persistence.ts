import { prisma } from "@/lib/db";
import { requireMembership } from "@/lib/db/access";
import type { EmbeddingTarget } from "@/lib/embeddings/types";
import { EmbeddingStatus } from "@/lib/generated/prisma/enums";

const STALE_EMBEDDING_MS = 10 * 60 * 1000;

export type EmbeddingClaimOutcome =
  | { outcome: "claimed"; documentId: string }
  | { outcome: "in_progress"; documentId: string }
  | { outcome: "not_found"; documentId: string };

export async function lookupDocumentForEmbedding(
  documentId: string,
): Promise<EmbeddingTarget | null> {
  const document = await prisma.document.findUnique({
    where: { id: documentId },
    select: {
      id: true,
      uploadedBy: true,
      status: true,
      knowledgeBase: { select: { id: true, organizationId: true } },
      chunks: {
        orderBy: { chunkIndex: "asc" },
        select: {
          id: true,
          content: true,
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
    uploadedBy: document.uploadedBy,
    status: document.status,
    chunks: document.chunks.map((chunk) => ({
      id: chunk.id,
      content: chunk.content,
      embedding: chunk.embedding,
    })),
  };
}

export async function claimDocumentForEmbedding(
  documentId: string,
): Promise<EmbeddingClaimOutcome> {
  const now = new Date();

  return prisma.$transaction(async (tx) => {
    const document = await tx.document.findUnique({
      where: { id: documentId },
      select: { status: true, processingStartedAt: true },
    });
    if (!document) {
      return { outcome: "not_found" as const, documentId };
    }

    if (document.status === "DELETING" || document.status === "DELETED") {
      return { outcome: "not_found" as const, documentId };
    }

    if (
      document.status === "EMBEDDING" &&
      document.processingStartedAt &&
      now.getTime() - document.processingStartedAt.getTime() < STALE_EMBEDDING_MS
    ) {
      return { outcome: "in_progress" as const, documentId };
    }

    await tx.document.update({
      where: { id: documentId },
      data: {
        status: "EMBEDDING",
        processingStartedAt: now,
        errorMessage: null,
      },
    });
    return { outcome: "claimed" as const, documentId };
  });
}

export async function persistEmbeddingMetadata(params: {
  chunkId: string;
  model: string;
  dimensions: number;
  status: "SUCCEEDED" | "FAILED";
  contentHash: string | null;
  errorMessage: string | null;
}): Promise<void> {
  await prisma.chunkEmbedding.upsert({
    where: { chunkId: params.chunkId },
    create: {
      chunkId: params.chunkId,
      model: params.model,
      dimensions: params.dimensions,
      status:
        params.status === "SUCCEEDED"
          ? EmbeddingStatus.SUCCEEDED
          : EmbeddingStatus.FAILED,
      contentHash: params.contentHash,
      errorMessage: params.errorMessage,
      generatedAt: params.status === "SUCCEEDED" ? new Date() : null,
    },
    update: {
      model: params.model,
      dimensions: params.dimensions,
      status:
        params.status === "SUCCEEDED"
          ? EmbeddingStatus.SUCCEEDED
          : EmbeddingStatus.FAILED,
      contentHash: params.contentHash,
      errorMessage: params.errorMessage,
      generatedAt: params.status === "SUCCEEDED" ? new Date() : null,
    },
  });
}

export async function markDocumentEmbedded(documentId: string): Promise<void> {
  await prisma.document.update({
    where: { id: documentId },
    data: {
      status: "EMBEDDED",
      errorMessage: null,
      processingStartedAt: null,
    },
  });
}

export async function failDocumentForEmbedding(
  documentId: string,
  message: string,
): Promise<void> {
  await prisma.document.update({
    where: { id: documentId },
    data: {
      status: "FAILED",
      errorMessage: message.slice(0, 2000),
      processingStartedAt: null,
    },
  });
}

export async function getDocumentEmbeddingsForMember(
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
      chunks: {
        orderBy: { chunkIndex: "asc" },
        select: {
          id: true,
          chunkIndex: true,
          embedding: {
            select: {
              model: true,
              dimensions: true,
              status: true,
              contentHash: true,
              errorMessage: true,
              generatedAt: true,
            },
          },
        },
      },
    },
  });
}
