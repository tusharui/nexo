import { mergedDocumentIds } from "@/lib/retrieval/filters/schema";
import type { ResolvedRetrievalFilters } from "@/lib/retrieval/filters/types";

export function buildQdrantFilter(filters: ResolvedRetrievalFilters): {
  must: Array<Record<string, unknown>>;
} {
  const must: Array<Record<string, unknown>> = [
    { key: "organizationId", match: { value: filters.organizationId } },
    { key: "knowledgeBaseId", match: { value: filters.knowledgeBaseId } },
  ];

  const documentIds = mergedDocumentIds(filters);
  if (documentIds.length === 1) {
    must.push({ key: "documentId", match: { value: documentIds[0] } });
  } else if (documentIds.length > 1) {
    must.push({ key: "documentId", match: { any: documentIds } });
  }

  if (filters.filename) {
    must.push({ key: "filename", match: { value: filters.filename } });
  }

  return { must };
}
