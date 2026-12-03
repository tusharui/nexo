import type { RetrievedChunk } from "@/lib/retrieval/types";
import type { EmbeddingConfig } from "@/lib/embeddings/types";

export interface MMRConfig {
  enabled: boolean;
  lambda: number;
  candidateTopK: number;
  finalTopK: number;
}

export interface MMRInput {
  query: string;
  chunks: RetrievedChunk[];
  topK?: number;
  queryVector?: number[];
  config?: Partial<MMRConfig>;
  knowledgeBaseId?: string;
  organizationId?: string;
}

export interface MMRDiagnostics {
  enabled: boolean;
  attempted: boolean;
  lambda: number;
  candidateCount: number;
  deduplicatedCount: number;
  selectedCount: number;
  validVectorCount: number;
  missingVectorCount: number;
  invalidVectorCount: number;
  embeddingDurationMs: number;
  vectorFetchDurationMs: number;
  durationMs: number;
  degraded: boolean;
  fallbackUsed: boolean;
  failureCode?: string;
}

export interface MMRResult {
  results: RetrievedChunk[];
  diagnostics: MMRDiagnostics;
}

export interface MMRDeps {
  embedQuery: (
    text: string,
    config: Partial<EmbeddingConfig>,
  ) => Promise<{ status: string; vector: number[]; error?: string }>;
  fetchVectors: (chunkIds: string[]) => Promise<Map<string, number[]>>;
  embeddingConfig: Partial<EmbeddingConfig>;
  sleep?: (ms: number) => Promise<void>;
}
