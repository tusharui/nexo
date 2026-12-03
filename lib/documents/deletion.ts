import { prisma } from "@/lib/db";
import { requireMembership } from "@/lib/db/access";
import { QdrantError } from "@/lib/qdrant/errors";
import { invalidateDocument, invalidateKnowledgeBase } from "@/lib/query/cache";

const STALE_DELETION_MS = 5 * 60 * 1000;

export interface DeletionClaimResult {
  outcome: "claimed" | "already_deleted" | "in_progress" | "not_found" | "not_authorized";
  documentId: string;
  storageKey?: string;
  knowledgeBaseId?: string;
}

export async function claimDocumentForDeletion(
  organizationId: string,
  userId: string,
  documentId: string,
): Promise<DeletionClaimResult> {
  await requireMembership(organizationId, userId);

  const now = new Date();
  const claim = await prisma.$transaction(async (tx) => {
    const document = await tx.document.findFirst({
      where: { id: documentId, knowledgeBase: { organizationId } },
      select: {
        id: true,
        storageKey: true,
        status: true,
        uploadedBy: true,
        deletionStartedAt: true,
        knowledgeBaseId: true,
      },
    });

    if (!document || document.uploadedBy !== userId) {
      if (!document) return { outcome: "not_found" as const, documentId };
      return { outcome: "not_authorized" as const, documentId };
    }

    if (document.status === "DELETED") {
      return { outcome: "already_deleted" as const, documentId };
    }

    if (
      document.status === "DELETING" &&
      document.deletionStartedAt &&
      now.getTime() - document.deletionStartedAt.getTime() < STALE_DELETION_MS
    ) {
      return { outcome: "in_progress" as const, documentId };
    }

    await tx.document.update({
      where: { id: document.id },
      data: {
        status: "DELETING",
        deletionStartedAt: now,
        deletionError: null,
        deletionAttempts: { increment: 1 },
      },
    });

    return {
      outcome: "claimed" as const,
      documentId: document.id,
      storageKey: document.storageKey,
      knowledgeBaseId: document.knowledgeBaseId,
    };
  });

  if (claim.outcome === "claimed") {
    invalidateDocument(documentId);
    if (claim.knowledgeBaseId) invalidateKnowledgeBase(claim.knowledgeBaseId);
    await prisma.ingestionOutbox.updateMany({
      where: { documentId, status: { not: "PUBLISHED" } },
      data: { status: "CANCELLED", lastError: "Document deletion requested" },
    });
  }

  return claim;
}

export async function failDocumentDeletion(
  documentId: string,
  message: string,
): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await prisma.document.update({
        where: { id: documentId },
        data: {
          status: "DELETING",
          deletionError: message.slice(0, 2000),
        },
      });
      return;
    } catch (error) {
      if (attempt === 2) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
    }
  }
}

export function isQdrantNotFoundError(error: unknown): boolean {
  return error instanceof QdrantError && error.code === "NOT_FOUND";
}
