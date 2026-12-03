export interface GenerationSource {
  sourceId: string;
  chunkId: string;
  documentId: string;
  documentName: string;
  content: string;
  pageNumber?: number;
  sectionHeading?: string;
  score: number;
}

export interface GenerationCitation {
  sourceId: string;
  chunkId: string;
  documentId: string;
  documentName: string;
  pageNumber?: number;
  quote?: string;
}

export interface GenerationResult {
  answer: string;
  citations: GenerationCitation[];
  insufficientContext: boolean;
  queryRewrite?: import("@/lib/query-rewriting/types").QueryRewriteResult;
  rerank?: import("@/lib/reranking/types").RerankDiagnostics;
  mmr?: import("@/lib/mmr/types").MMRDiagnostics;
  context?: import("@/lib/context/types").ContextDiagnostics;
  contextTokens?: import("@/lib/context/types").ContextTokenUsage;
  conflicts?: Array<{ summary: string; sourceIds: string[] }>;
  grounding?: import("@/lib/grounding/types").GroundingDiagnostics;
  usage?: TokenUsage;
  promptVersion?: string;
  retrieval?: {
    searchQueries: string[];
    candidateCount: number;
    mode: "hybrid" | "dense" | "keyword" | undefined;
  };
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface GenerationConfig {
  provider: string;
  model: string;
  temperature: number;
  maxOutputTokens: number;
  maxContextCharacters: number;
  requestTimeoutMs: number;
  maxRetries: number;
  retryDelayMs: number;
}

export interface ConversationMessage {
  role: "user" | "assistant";
  content: string;
}
