export const QUERY_TYPES = [
  "standalone",
  "ambiguous",
  "follow_up",
  "comparison",
  "multi_part",
  "keyword_lookup",
  "clarification",
] as const;

export type QueryType = (typeof QUERY_TYPES)[number];

export type QueryRole = "user" | "assistant";

export interface QueryConversationTurn {
  role: QueryRole;
  content: string;
}

export interface QueryClassification {
  queryType: QueryType;
  requiresRewriting: boolean;
  shouldExpand: boolean;
  reasons: string[];
}

export interface QueryRewriteConfig {
  enabled: boolean;
  model: string;
  temperature: number;
  maxOutputTokens: number;
  requestTimeoutMs: number;
  maxQueryLength: number;
  maxAdditionalQueries: number;
  maxSearchQueries: number;
  maxHistoryMessages: number;
  maxHistoryCharacters: number;
  enableExpansion: boolean;
  nearDuplicateThreshold: number;
  inputCostPerMillionTokens: number;
  outputCostPerMillionTokens: number;
}

export interface QueryTokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  estimated: boolean;
}

export interface QueryRewriteDiagnostics {
  durationMs: number;
  model: string;
  skipped: boolean;
  usedFallback: boolean;
  fallbackReason?: string;
  usage: QueryTokenUsage;
}

export interface QueryRewriteResult {
  originalQuery: string;
  rewrittenQuery: string;
  standaloneQuery: string;
  isFollowUp: boolean;
  resolvedReferences: string[];
  clarificationNeeded: boolean;
  additionalQueries: string[];
  searchQueries: string[];
  queryType: QueryType;
  requiresRewriting: boolean;
  usedFallback: boolean;
  fallbackReason?: string;
  classification: QueryClassification;
  diagnostics: QueryRewriteDiagnostics;
}

export interface QueryRewriteInput {
  query: string;
  history?: QueryConversationTurn[];
  config?: Partial<QueryRewriteConfig>;
  abortSignal?: AbortSignal;
}

export interface QueryRewriteClientParams {
  model: string;
  systemInstruction: string;
  userPrompt: string;
  temperature: number;
  maxOutputTokens: number;
  requestTimeoutMs: number;
  responseJsonSchema?: unknown;
  abortSignal?: AbortSignal;
}

export interface QueryRewriteClient {
  generate(params: QueryRewriteClientParams): Promise<string>;
}
