import type { GenerationSource } from "@/lib/generation/types";
import type { ConversationTurn } from "@/lib/conversation/types";
import type { RetrievedChunk } from "@/lib/retrieval/types";

export interface ContextConfig {
  enabled: boolean;
  maxPromptTokens: number;
  maxEvidenceTokens: number;
  maxHistoryTokens: number;
  maxOutputTokens: number;
  maxEvidenceChunks: number;
  maxHistoryMessages: number;
  maxContextCharacters: number;
  charsPerToken: number;
}

export interface ContextInput {
  question: string;
  contextualizedQuery?: string;
  chunks: RetrievedChunk[];
  history?: ConversationTurn[];
  config?: Partial<ContextConfig>;
}

export interface ContextSource extends GenerationSource {
  evidenceId: string;
  tokenEstimate: number;
}

export interface ContextExclusion {
  chunkId: string;
  reason: "duplicate" | "overlap" | "token_budget" | "max_chunks" | "empty";
}

export interface ContextTokenUsage {
  estimated: boolean;
  promptTokens: number;
  systemTokens: number;
  queryTokens: number;
  historyTokens: number;
  evidenceTokens: number;
  outputTokens: number;
}

export interface ContextDiagnostics {
  enabled: boolean;
  candidateCount: number;
  deduplicatedCount: number;
  selectedCount: number;
  excluded: ContextExclusion[];
  historyCount: number;
  truncated: boolean;
  durationMs: number;
}

export interface ContextResult {
  sources: ContextSource[];
  history: ConversationTurn[];
  contextText: string;
  tokenUsage: ContextTokenUsage;
  diagnostics: ContextDiagnostics;
}
