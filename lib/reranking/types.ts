import type { RetrievedChunk } from "@/lib/retrieval/types";

export type RerankProviderName = "cohere";

export interface RerankConfig {
  enabled: boolean;
  provider: RerankProviderName;
  model: string;
  topN: number;
  maxCandidates: number;
  maxQueryCharacters: number;
  maxDocumentCharacters: number;
  maxTokensPerDocument: number;
  timeoutMs: number;
  maxRetries: number;
  retryDelayMs: number;
  baseUrl: string;
  searchCostPerThousandUnits: number;
  inputCostPerMillionTokens: number;
  outputCostPerMillionTokens: number;
}

export interface RerankUsage {
  inputTokens?: number;
  outputTokens?: number;
  searchUnits?: number;
}

export interface RerankProviderRequest {
  model: string;
  query: string;
  documents: string[];
  topN: number;
  maxTokensPerDocument: number;
  timeoutMs: number;
  baseUrl: string;
  signal?: AbortSignal;
}

export interface RerankProviderResponse {
  results: Array<{
    index: number;
    relevanceScore: number;
  }>;
  usage?: RerankUsage;
}

export interface RerankProvider {
  name: RerankProviderName;
  rerank(request: RerankProviderRequest): Promise<RerankProviderResponse>;
}

export interface RerankDiagnostics {
  enabled: boolean;
  attempted: boolean;
  provider: string;
  model: string;
  candidateCount: number;
  deduplicatedCount: number;
  cappedCount: number;
  sentCount: number;
  rerankedCount: number;
  unscoredCount: number;
  resultCount: number;
  inputCharacters: number;
  durationMs: number;
  providerDurationMs: number;
  retryCount: number;
  partial: boolean;
  fallbackUsed: boolean;
  degraded: boolean;
  failureCode?: string;
  usage: RerankUsage;
  estimatedCostUsd: number;
}

export interface RerankResult {
  results: RetrievedChunk[];
  diagnostics: RerankDiagnostics;
}

export interface RerankInput {
  query: string;
  chunks: RetrievedChunk[];
  topN?: number;
  knowledgeBaseId?: string;
  organizationId?: string;
  config?: Partial<RerankConfig>;
  signal?: AbortSignal;
}

export interface CreateRerankProviderOptions {
  apiKey?: string;
  fetchImpl?: typeof fetch;
}

export interface RerankDeps {
  createProvider: (config: RerankConfig) => RerankProvider;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  provider?: RerankProvider;
}
