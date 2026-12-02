import { mergedDocumentIds } from "@/lib/retrieval/filters/schema";
import type { ResolvedRetrievalFilters } from "@/lib/retrieval/filters/types";

export interface FilterableDocument {
  id: string;
  name: string;
  originalFilename?: string;
  mimeType?: string;
  createdAt?: Date;
}

export interface FilterableChunk {
  metadata: unknown;
  document: FilterableDocument;
}

function stringValues(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function overlaps(actual: string[], expected: string[]): boolean {
  const set = new Set(actual);
  return expected.some((value) => set.has(value));
}

export function chunkMatchesResolvedFilters(
  chunk: FilterableChunk,
  filters: ResolvedRetrievalFilters,
): boolean {
  const ids = mergedDocumentIds(filters);
  if (ids.length > 0 && !ids.includes(chunk.document.id)) return false;

  const filename = chunk.document.name;
  if (filters.filename && filename !== filters.filename && chunk.document.originalFilename !== filters.filename) {
    return false;
  }
  if (filters.mimeType && chunk.document.mimeType?.toLowerCase() !== filters.mimeType.toLowerCase()) {
    return false;
  }
  if (filters.fileExtension) {
    const name = chunk.document.originalFilename ?? filename;
    if (!name.toLowerCase().endsWith(`.${filters.fileExtension}`)) return false;
  }
  if (filters.uploadedAfter && chunk.document.createdAt) {
    if (chunk.document.createdAt.getTime() < new Date(filters.uploadedAfter).getTime()) return false;
  }
  if (filters.uploadedBefore && chunk.document.createdAt) {
    if (chunk.document.createdAt.getTime() >= new Date(filters.uploadedBefore).getTime()) return false;
  }

  const metadata =
    chunk.metadata && typeof chunk.metadata === "object" && !Array.isArray(chunk.metadata)
      ? (chunk.metadata as Record<string, unknown>)
      : {};
  if (filters.tags && !overlaps(stringValues(metadata.tags), filters.tags)) return false;
  if (filters.categories && !overlaps(stringValues(metadata.categories), filters.categories)) return false;
  if (filters.sourceType && metadata.sourceType !== filters.sourceType) return false;

  return true;
}
