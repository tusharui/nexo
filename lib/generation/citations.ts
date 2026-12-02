import type { GenerationCitation, GenerationSource } from "@/lib/generation/types";
import type { ModelCitation } from "@/lib/generation/schema";

export function resolveCitations(
  modelCitations: ModelCitation[],
  sources: GenerationSource[],
): GenerationCitation[] {
  const sourceById = new Map(sources.map((source) => [source.sourceId, source]));
  const resolved: GenerationCitation[] = [];

  for (const citation of modelCitations) {
    const source = sourceById.get(citation.source_id);
    if (!source) continue;
    if (citation.chunk_id !== source.chunkId) continue;
    if (citation.document_id !== source.documentId) continue;

    const quote = citation.quote?.trim().slice(0, 240);
    if (quote && !source.content.toLowerCase().includes(quote.toLowerCase())) {
      continue;
    }

    resolved.push({
      sourceId: source.sourceId,
      chunkId: source.chunkId,
      documentId: source.documentId,
      documentName: source.documentName,
      ...(source.pageNumber !== undefined ? { pageNumber: source.pageNumber } : {}),
      ...(quote ? { quote } : {}),
    });
  }

  return resolved;
}
