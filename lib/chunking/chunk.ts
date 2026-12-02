import { resolveChunkingConfig } from "@/lib/chunking/config";
import { ChunkingError } from "@/lib/chunking/errors";
import { buildSourceSpans, metadataForSpan } from "@/lib/chunking/metadata";
import { isMeaningfulText, splitTextIntoSpans } from "@/lib/chunking/split";
import type { ChunkDocumentInput, TextChunk } from "@/lib/chunking/types";

export function chunkDocument(input: ChunkDocumentInput): TextChunk[] {
  if (input.text.length === 0 || !isMeaningfulText(input.text)) {
    throw new ChunkingError(
      "EMPTY_TEXT",
      "Cannot chunk empty or whitespace-only text",
      false,
    );
  }

  const config = resolveChunkingConfig(input.config ?? {});
  const lengthFn = input.lengthFn ?? ((value: string) => value.length);
  const spans = splitTextIntoSpans(input.text, config, lengthFn);
  const sourceSpans = buildSourceSpans(input.text, input.sections ?? []);

  const chunks: TextChunk[] = [];
  for (const span of spans) {
    const content = input.text.slice(span.start, span.end);
    if (content.length === 0 || !isMeaningfulText(content)) continue;
    if (lengthFn(content) > config.chunkSize) {
      throw new ChunkingError(
        "CHUNK_TOO_LARGE",
        "A generated chunk exceeds the configured chunk size",
        false,
      );
    }

    const source = metadataForSpan(span, sourceSpans);
    chunks.push({
      content,
      index: chunks.length,
      metadata: {
        documentId: input.document.id,
        organizationId: input.document.organizationId,
        knowledgeBaseId: input.document.knowledgeBaseId,
        filename: input.document.filename,
        ...(source.pageNumber !== undefined
          ? { pageNumber: source.pageNumber }
          : {}),
        ...(source.sectionHeading !== undefined
          ? { sectionHeading: source.sectionHeading }
          : {}),
        startChar: span.start,
        endChar: span.end,
        characterCount: content.length,
      },
    });
  }

  if (chunks.length === 0) {
    throw new ChunkingError("NO_CHUNKS", "No meaningful chunks were produced", false);
  }
  if (chunks.length > config.maxChunks) {
    throw new ChunkingError(
      "LIMIT_EXCEEDED",
      "Document would produce too many chunks",
      false,
    );
  }

  return chunks;
}
