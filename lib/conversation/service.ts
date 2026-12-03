import { resolveConversationMemoryConfig } from "@/lib/conversation/config";
import {
  directQueryRewrite,
  rewriteQuery,
} from "@/lib/query-rewriting/service";
import type { QueryRewriteClient } from "@/lib/query-rewriting/types";
import type {
  ContextualizeInput,
  ContextualizeResult,
} from "@/lib/conversation/types";

export interface ContextualizeDeps {
  client?: QueryRewriteClient;
}

export async function contextualizeQuery(
  input: ContextualizeInput,
  overrides: ContextualizeDeps = {},
): Promise<ContextualizeResult> {
  const config = resolveConversationMemoryConfig(input.config);
  const history = input.history ?? [];
  const contextMessageCount = Math.min(history.length, config.maxHistoryMessages);

  if (!config.enabled || contextMessageCount === 0) {
    return {
      ...directQueryRewrite(input.query),
      contextMessageCount,
    };
  }

  const rewritten = await rewriteQuery(
    {
      query: input.query,
      history: history.slice(-config.maxHistoryMessages),
      ...(input.abortSignal ? { abortSignal: input.abortSignal } : {}),
    },
    {
      ...(overrides.client ? { client: overrides.client } : {}),
      config: {
        ...input.rewriteConfig,
        maxHistoryMessages: config.maxHistoryMessages,
        maxHistoryCharacters: config.maxHistoryCharacters,
      },
    },
  );

  return {
    ...rewritten,
    standaloneQuery: rewritten.standaloneQuery || rewritten.rewrittenQuery,
    contextMessageCount,
  };
}
