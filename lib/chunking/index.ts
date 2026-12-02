export { chunkDocument } from "@/lib/chunking/chunk";
export {
  chunkingConfigSchema,
  defaultChunkingConfig,
  resolveChunkingConfig,
} from "@/lib/chunking/config";
export { ChunkingError } from "@/lib/chunking/errors";
export { buildSourceSpans, metadataForSpan } from "@/lib/chunking/metadata";
export { isMeaningfulText, splitTextIntoSpans } from "@/lib/chunking/split";
export type {
  ChunkableDocument,
  ChunkDocumentInput,
  ChunkingConfig,
  LengthFn,
  SourceSpan,
  TextChunk,
  TextChunkMetadata,
  TextSpan,
} from "@/lib/chunking/types";
