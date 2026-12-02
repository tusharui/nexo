import type { ExtractionSection } from "@/lib/extraction/types";

export interface ChunkingConfig {
  chunkSize: number;
  chunkOverlap: number;
  minChunkSize: number;
  maxChunkSize: number;
  maxChunks: number;
  separators: string[];
  lengthUnit: "characters";
}

export type LengthFn = (text: string) => number;

export interface ChunkableDocument {
  id: string;
  organizationId: string;
  knowledgeBaseId: string;
  filename: string;
}

export interface TextSpan {
  start: number;
  end: number;
}

export interface SourceSpan extends TextSpan {
  pageNumber?: number;
  sectionHeading?: string;
}

export interface TextChunkMetadata {
  documentId: string;
  organizationId: string;
  knowledgeBaseId: string;
  filename: string;
  pageNumber?: number;
  sectionHeading?: string;
  startChar: number;
  endChar: number;
  characterCount: number;
}

export interface TextChunk {
  content: string;
  index: number;
  metadata: TextChunkMetadata;
}

export interface ChunkDocumentInput {
  text: string;
  document: ChunkableDocument;
  sections?: ExtractionSection[];
  config?: Partial<ChunkingConfig>;
  lengthFn?: LengthFn;
}
