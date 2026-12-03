import { z } from "zod";
import { prisma } from "@/lib/db";
import { Prisma } from "@/lib/generated/prisma/client";
import { requireMembership } from "@/lib/db/access";
import { ChunkingError } from "@/lib/chunking/errors";
import { toStableChunkId } from "@/lib/ingestion/ids";
import type { ExtractionSection } from "@/lib/extraction/types";
import type { TextChunk } from "@/lib/chunking/types";

const STALE_CHUNKING_MS = 10 * 60 * 1000;

const sectionsSchema = z.array(
  z.object({
    heading: z.string().optional(),
    text: z.string(),
    pageNumber: z.number().int().optional(),
  }),
);

export interface ChunkingDocument {
  id: string;
  organizationId: string;
  knowledgeBaseId: string;
  filename: string;
  uploadedBy: string;
  status: string;
  text: string;
  sections: ExtractionSection[];
}

export type ChunkClaimOutcome =
  | { outcome: "claimed"; document: ChunkingDocument }
  | { outcome: "already_done"; documentId: string }
  | { outcome: "in_progress"; documentId: string }
  | { outcome: "not_found"; documentId: string }
  | { outcome: "not_ready"; documentId: string };

const chunkingDocumentSelect = {
  id: true,
  originalFilename: true,
  status: true,
  uploadedBy: true,
  knowledgeBase: { select: { id: true, organizationId: true } },
  extraction: { select: { text: true, sections: true } },
} as const;

function toChunkingDocument(document: {
  id: string;
  originalFilename: string;
  status: string;
  uploadedBy: string;
  knowledgeBase: { id: string; organizationId: string };
  extraction: { text: string; sections: Prisma.JsonValue } | null;
}): ChunkingDocument | null {
  if (!document.extraction) return null;
  const parsed = sectionsSchema.safeParse(document.extraction.sections);
  return {
    id: document.id,
    organizationId: document.knowledgeBase.organizationId,
    knowledgeBaseId: document.knowledgeBase.id,
    filename: document.originalFilename,
    uploadedBy: document.uploadedBy,
    status: document.status,
    text: document.extraction.text,
    sections: parsed.success ? parsed.data : [],
  };
}

export async function lookupDocumentForChunking(
  documentId: string,
): Promise<ChunkingDocument | null> {
  const document = await prisma.document.findUnique({
    where: { id: documentId },
    select: chunkingDocumentSelect,
  });
  return document ? toChunkingDocument(document) : null;
}

export async function claimDocumentForChunking(
  documentId: string,
): Promise<ChunkClaimOutcome> {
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
      return { outcome: "not_ready" as const, documentId };
    }

    if (
      (document.status === "CHUNKED" || document.status === "EXTRACTED") &&
      (await tx.documentChunk.count({ where: { documentId } })) > 0
    ) {
      if (document.status === "CHUNKED") {
        return { outcome: "already_done" as const, documentId };
      }
    }

    if (
      document.status === "CHUNKING" &&
      document.processingStartedAt &&
      now.getTime() - document.processingStartedAt.getTime() < STALE_CHUNKING_MS
    ) {
      return { outcome: "in_progress" as const, documentId };
    }

    await tx.document.update({
      where: { id: documentId },
      data: {
        status: "CHUNKING",
        processingStartedAt: now,
        errorMessage: null,
      },
    });

    const claimed = await tx.document.findUnique({
      where: { id: documentId },
      select: chunkingDocumentSelect,
    });
    const result = claimed ? toChunkingDocument(claimed) : null;
    if (!result) {
      return { outcome: "not_found" as const, documentId };
    }
    return { outcome: "claimed" as const, document: result };
  });
}

export function validateChunksForPersistence(
  documentId: string,
  chunks: TextChunk[],
): void {
  if (chunks.length === 0) {
    throw new ChunkingError(
      "INVALID_CHUNKS",
      "Cannot persist an empty chunk set",
      false,
    );
  }

  for (const [index, chunk] of chunks.entries()) {
    if (
      chunk.index !== index ||
      chunk.content.length === 0 ||
      chunk.metadata.documentId !== documentId ||
      chunk.metadata.startChar < 0 ||
      chunk.metadata.endChar <= chunk.metadata.startChar ||
      chunk.metadata.characterCount !== chunk.content.length
    ) {
      throw new ChunkingError(
        "INVALID_CHUNKS",
        "Invalid chunk output was rejected before persistence",
        false,
      );
    }
  }
}

export async function persistChunks(
  documentId: string,
  chunks: TextChunk[],
): Promise<void> {
  validateChunksForPersistence(documentId, chunks);

  await prisma.$transaction(async (tx) => {
    await tx.documentChunk.deleteMany({ where: { documentId } });
    await tx.documentChunk.createMany({
      data: chunks.map((chunk) => {
        const metadata = {
          documentId: chunk.metadata.documentId,
          organizationId: chunk.metadata.organizationId,
          knowledgeBaseId: chunk.metadata.knowledgeBaseId,
          filename: chunk.metadata.filename,
          startChar: chunk.metadata.startChar,
          endChar: chunk.metadata.endChar,
          characterCount: chunk.metadata.characterCount,
          ...(chunk.metadata.pageNumber !== undefined
            ? { pageNumber: chunk.metadata.pageNumber }
            : {}),
          ...(chunk.metadata.sectionHeading !== undefined
            ? { sectionHeading: chunk.metadata.sectionHeading }
            : {}),
        };

        return {
          id: toStableChunkId(documentId, chunk.index, chunk.content),
          documentId,
          chunkIndex: chunk.index,
          content: chunk.content,
          tokenCount: 0,
          pageNumber: chunk.metadata.pageNumber ?? null,
          metadata: metadata as Prisma.InputJsonValue,
        };
      }),
    });

    await tx.document.update({
      where: { id: documentId },
      data: {
        status: "CHUNKED",
        totalChunks: chunks.length,
        errorMessage: null,
        processingStartedAt: null,
      },
    });
  });
}

export async function failChunking(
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

export async function getDocumentChunksForMember(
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
          content: true,
          pageNumber: true,
          metadata: true,
        },
      },
    },
  });
}
