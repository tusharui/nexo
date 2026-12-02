import { prisma } from "@/lib/db";
import { Prisma } from "@/lib/generated/prisma/client";
import { requireMembership } from "@/lib/db/access";
import type { ExtractionResult } from "@/lib/extraction/types";

const STALE_PROCESSING_MS = 10 * 60 * 1000;

export interface ProcessingDocument {
  id: string;
  storageKey: string;
  originalFilename: string;
  mimeType: string;
  fileSize: bigint;
  uploadedBy: string;
  status: string;
  organizationId: string;
}

export type ClaimOutcome =
  | { outcome: "claimed"; document: ProcessingDocument }
  | { outcome: "already_done"; documentId: string }
  | { outcome: "in_progress"; documentId: string }
  | { outcome: "not_found"; documentId: string };

const processingDocumentSelect = {
  id: true,
  storageKey: true,
  originalFilename: true,
  mimeType: true,
  fileSize: true,
  uploadedBy: true,
  status: true,
  knowledgeBase: { select: { organizationId: true } },
} as const;

function toProcessingDocument(
  document: {
    id: string;
    storageKey: string;
    originalFilename: string;
    mimeType: string;
    fileSize: bigint;
    uploadedBy: string;
    status: string;
    knowledgeBase: { organizationId: string };
  },
): ProcessingDocument {
  return {
    id: document.id,
    storageKey: document.storageKey,
    originalFilename: document.originalFilename,
    mimeType: document.mimeType,
    fileSize: document.fileSize,
    uploadedBy: document.uploadedBy,
    status: document.status,
    organizationId: document.knowledgeBase.organizationId,
  };
}

export async function lookupDocumentForExtraction(
  documentId: string,
): Promise<ProcessingDocument | null> {
  const document = await prisma.document.findUnique({
    where: { id: documentId },
    select: processingDocumentSelect,
  });
  return document ? toProcessingDocument(document) : null;
}

export async function claimDocumentForExtraction(
  documentId: string,
): Promise<ClaimOutcome> {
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

    if (document.status === "EXTRACTED") {
      const extraction = await tx.documentExtraction.findUnique({
        where: { documentId },
        select: { id: true },
      });
      if (extraction) {
        return { outcome: "already_done" as const, documentId };
      }
    }

    if (
      document.status === "PROCESSING" &&
      document.processingStartedAt &&
      now.getTime() - document.processingStartedAt.getTime() < STALE_PROCESSING_MS
    ) {
      return { outcome: "in_progress" as const, documentId };
    }

    await tx.document.update({
      where: { id: documentId },
      data: {
        status: "PROCESSING",
        processingStartedAt: now,
        errorMessage: null,
      },
    });

    const claimed = await tx.document.findUnique({
      where: { id: documentId },
      select: processingDocumentSelect,
    });
    if (!claimed) {
      return { outcome: "not_found" as const, documentId };
    }
    return { outcome: "claimed" as const, document: toProcessingDocument(claimed) };
  });
}

export async function persistExtraction(
  documentId: string,
  result: ExtractionResult,
): Promise<void> {
  const metadata = {
    filename: result.metadata.filename,
    mimeType: result.metadata.mimeType,
    fileSize: result.metadata.fileSize,
    pageCount: result.metadata.pageCount ?? null,
    wordCount: result.metadata.wordCount,
    characterCount: result.metadata.characterCount,
    extractionMethod: result.metadata.extractionMethod,
    warnings: result.warnings,
  };

  await prisma.$transaction(async (tx) => {
    await tx.documentExtraction.upsert({
      where: { documentId },
      create: {
        documentId,
        text: result.text,
        metadata: metadata as Prisma.InputJsonValue,
        sections: (result.sections ?? []) as unknown as Prisma.InputJsonValue,
        pageCount: result.metadata.pageCount ?? null,
        wordCount: result.metadata.wordCount,
        characterCount: result.metadata.characterCount,
        extractionMethod: result.metadata.extractionMethod,
      },
      update: {
        text: result.text,
        metadata: metadata as Prisma.InputJsonValue,
        sections: (result.sections ?? []) as unknown as Prisma.InputJsonValue,
        pageCount: result.metadata.pageCount ?? null,
        wordCount: result.metadata.wordCount,
        characterCount: result.metadata.characterCount,
        extractionMethod: result.metadata.extractionMethod,
      },
    });

    await tx.document.update({
      where: { id: documentId },
      data: {
        status: "EXTRACTED",
        errorMessage: null,
        processingStartedAt: null,
      },
    });
  });
}

export async function failExtraction(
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

export async function getDocumentExtractionForMember(
  organizationId: string,
  userId: string,
  documentId: string,
) {
  await requireMembership(organizationId, userId);
  return prisma.document.findFirst({
    where: { id: documentId, knowledgeBase: { organizationId } },
    select: {
      id: true,
      name: true,
      status: true,
      errorMessage: true,
      extraction: true,
    },
  });
}
