import type { QueryRewriteConfig, QueryRewriteResult } from "@/lib/query-rewriting/types";

export type ConversationRole = "user" | "assistant";

export interface ConversationTurn {
  role: ConversationRole;
  content: string;
}

export interface ConversationMemoryConfig {
  enabled: boolean;
  maxHistoryMessages: number;
  maxHistoryCharacters: number;
}

export interface ConversationContext {
  conversationId: string;
  organizationId: string;
  userId: string;
  knowledgeBaseId: string;
  title: string;
  messages: ConversationTurn[];
  truncated: boolean;
  totalMessages: number;
}

export interface ConversationHistoryInput {
  organizationId: string;
  userId: string;
  conversationId: string;
  excludeMessageId?: string;
  config?: Partial<ConversationMemoryConfig>;
}

export interface ConversationHistoryDeps {
  requireMembership: (organizationId: string, userId: string) => Promise<unknown>;
  findConversation: (
    organizationId: string,
    userId: string,
    conversationId: string,
  ) => Promise<{
    id: string;
    knowledgeBaseId: string;
    title: string;
  } | null>;
  findMessages: (params: {
    conversationId: string;
    excludeMessageId?: string;
    limit: number;
  }) => Promise<Array<{ id: string; role: string; content: string }>>;
}

export interface ContextualizeInput {
  query: string;
  history?: ConversationTurn[];
  config?: Partial<ConversationMemoryConfig>;
  rewriteConfig?: Partial<QueryRewriteConfig>;
  abortSignal?: AbortSignal;
}

export interface ContextualizeResult extends QueryRewriteResult {
  contextMessageCount: number;
}
