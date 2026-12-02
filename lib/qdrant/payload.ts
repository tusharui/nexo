import type { QdrantPayload } from "@/lib/qdrant/types";

interface ChunkMetadata {
  startChar?: number;
  endChar?: number;
  characterCount?: number;
  pageNumber?: number;
  sectionHeading?: string;
}

export function buildQdrantPayload(params: {
  organizationId: string;
  knowledgeBaseId: string;
  documentId: string;
  chunkId: string;
  chunkIndex: number;
  filename: string;
  pageNumber?: number | null;
  sectionHeading?: string | null;
  contentHash: string;
  metadata: unknown;
}): QdrantPayload {
  const metadata =
    params.metadata && typeof params.metadata === "object" && !Array.isArray(params.metadata)
      ? (params.metadata as ChunkMetadata)
      : {};

  return {
    organizationId: params.organizationId,
    knowledgeBaseId: params.knowledgeBaseId,
    documentId: params.documentId,
    chunkId: params.chunkId,
    chunkIndex: params.chunkIndex,
    filename: params.filename,
    ...(params.pageNumber !== null && params.pageNumber !== undefined
      ? { pageNumber: params.pageNumber }
      : metadata.pageNumber !== undefined
        ? { pageNumber: metadata.pageNumber }
        : {}),
    ...(params.sectionHeading
      ? { sectionHeading: params.sectionHeading }
      : metadata.sectionHeading
        ? { sectionHeading: metadata.sectionHeading }
        : {}),
    contentHash: params.contentHash,
    ...(typeof metadata.startChar === "number" ? { startChar: metadata.startChar } : {}),
    ...(typeof metadata.endChar === "number" ? { endChar: metadata.endChar } : {}),
    ...(typeof metadata.characterCount === "number"
      ? { characterCount: metadata.characterCount }
      : {}),
  };
}
