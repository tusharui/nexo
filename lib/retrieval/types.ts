import type { ResolvedRetrievalFilters, RetrievalFilterInput } from "@/lib/retrieval/filters/types";

export type RetrievalMode = "hybrid" | "dense" | "keyword";
export type RetrievalSource = "dense" | "keyword";
export type KeywordLanguage = "english" | "simple";

export interface RetrievalConfig {
  topK: number;
  maxTopK: number;
  scoreThreshold?: number;
  maxQueryLength: number;
}

export type RetrievalFilters = RetrievalFilterInput;

export interface HybridRetrievalConfig {
  mode: RetrievalMode;
  denseTopK: number;
  keywordTopK: number;
  finalTopK: number;
  rrfConstant: number;
  denseEnabled: boolean;
  keywordEnabled: boolean;
  maxQueryLength: number;
  scoreThreshold?: number;
  language: KeywordLanguage;
}

export interface ChunkSourceRank {
  rank: number;
  score: number;
}

export interface RetrievedChunkMetadata {
  chunkIndex: number;
  pageNumber?: number;
  sectionHeading?: string;
  startChar?: number;
  endChar?: number;
  characterCount?: number;
}

export interface RerankChunkMetadata {
  score: number;
  rank: number;
  provider: string;
  model: string;
  previousScore: number;
  previousRank: number;
}

export interface MMRChunkMetadata {
  score: number;
  rank: number;
  lambda: number;
  querySimilarity: number;
  redundancy: number;
  previousRank: number;
  previousScore: number;
}

export interface RetrievedChunk {
  chunkId: string;
  documentId: string;
  documentName: string;
  content: string;
  knowledgeBaseId: string;
  organizationId: string;
  score: number;
  retrievalSource: RetrievalSource;
  matchedSources: RetrievalSource[];
  originalRank: number;
  originalScore: number;
  dense?: ChunkSourceRank;
  keyword?: ChunkSourceRank;
  matchedLists?: number;
  rerank?: RerankChunkMetadata;
  mmr?: MMRChunkMetadata;
  metadata: RetrievedChunkMetadata;
}

export interface RetrievalMethodDiagnostics {
  attempted: boolean;
  succeeded: boolean;
  durationMs: number;
  resultCount: number;
  filteredOutCount: number;
  failureCode?: string;
}

export interface MultiQueryRunDiagnostics {
  queryCount: number;
  succeededCount: number;
  failedCount: number;
  resultCount: number;
  durationMs: number;
  rrfDurationMs: number;
  queries: Array<{
    index: number;
    durationMs: number;
    resultCount: number;
    failureCode?: string;
  }>;
}

export interface RetrievalDiagnostics {
  mode: RetrievalMode;
  totalDurationMs: number;
  embeddingDurationMs?: number;
  dense: RetrievalMethodDiagnostics;
  keyword: RetrievalMethodDiagnostics;
  rrfDurationMs?: number;
  multiQuery?: MultiQueryRunDiagnostics;
  fusedCount: number;
  degraded: boolean;
  failures: Array<{ method: RetrievalSource | "embedding"; code: string }>;
}

export interface RetrievalResult {
  results: RetrievedChunk[];
  diagnostics: RetrievalDiagnostics;
}

export interface RetrievalQueryInput {
  userId: string;
  query: string;
  knowledgeBaseId: string;
  filters?: RetrievalFilters;
  resolvedFilters?: ResolvedRetrievalFilters;
  config?: Partial<RetrievalConfig>;
  mode?: RetrievalMode;
  hybridConfig?: Partial<HybridRetrievalConfig>;
  signal?: AbortSignal;
}
