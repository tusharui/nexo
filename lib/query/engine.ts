import { loadConversationHistory } from "@/lib/conversation/history";
import { generateGroundedAnswer } from "@/lib/generation/service";
import { resolveGenerationConfig } from "@/lib/generation/config";
import type { GenerationResult } from "@/lib/generation/types";
import { HttpError } from "@/lib/http";
import {
  buildQueryCacheKey,
  getCachedResult,
  getQueryCacheStats,
  setCachedResult,
} from "@/lib/query/cache";
import { QueryMetricsCollector } from "@/lib/query/metrics";
import { normalizeCitationMarkers } from "@/lib/query/citations";
import { persistQueryExchange, type PersistedQuery } from "@/lib/query/persistence";
import { processQuery, type ProcessedQuery } from "@/lib/query/processing";
import { resolveQueryEngineConfig } from "@/lib/query/config";
import { resolvePromptVersion } from "@/lib/prompts/registry";
import { recordGenerationUsage, recordQuery } from "@/lib/cost/tracking";
import type { ConversationTurn } from "@/lib/conversation/types";
import type { QueryMetrics } from "@/lib/query/metrics";
import type {
  MMRConfig,
} from "@/lib/mmr/types";
import type {
  RerankConfig,
} from "@/lib/reranking/types";
import type {
  RetrievalFilters,
  RetrievalMode,
} from "@/lib/retrieval/types";
import type {
  QueryRewriteConfig,
} from "@/lib/query-rewriting/types";

export interface QueryEngineInput {
  userId: string;
  organizationId: string;
  knowledgeBaseId: string;
  query: string;
  conversationId?: string;
  history?: ConversationTurn[];
  documentId?: string;
  filters?: RetrievalFilters;
  topK?: number;
  retrievalMode?: RetrievalMode;
  rerank?: boolean;
  rerankConfig?: Partial<RerankConfig>;
  mmr?: boolean;
  mmrConfig?: Partial<MMRConfig>;
  rewriteConfig?: Partial<QueryRewriteConfig>;
  streaming?: boolean;
  persist?: boolean;
  persistUserMessage?: boolean;
  abortSignal?: AbortSignal;
  onToken?: (text: string) => void;
}

export interface QueryEngineResult extends GenerationResult {
  requestId: string;
  processing: ProcessedQuery;
  metrics: QueryMetrics;
  cached: boolean;
  conversationId?: string;
  persisted?: PersistedQuery;
  cacheStats: ReturnType<typeof getQueryCacheStats>;
}

export interface QueryEngineDeps {
  loadHistory: typeof loadConversationHistory;
  generate: typeof generateGroundedAnswer;
  persist: typeof persistQueryExchange;
  cacheGet: typeof getCachedResult;
  cacheSet: typeof setCachedResult;
  now: () => number;
}

const defaultDeps: QueryEngineDeps = {
  loadHistory: loadConversationHistory,
  generate: generateGroundedAnswer,
  persist: persistQueryExchange,
  cacheGet: getCachedResult,
  cacheSet: setCachedResult,
  now: () => Date.now(),
};

export async function executeQuery(
  input: QueryEngineInput,
  overrides: Partial<QueryEngineDeps> = {},
): Promise<QueryEngineResult> {
  const deps: QueryEngineDeps = { ...defaultDeps, ...overrides };
  const config = resolveQueryEngineConfig();
  const generationConfig = resolveGenerationConfig();
  const promptVersion =
    config.NEXO_QUERY_PROMPT_VERSION.trim().length > 0
      ? config.NEXO_QUERY_PROMPT_VERSION.trim()
      : resolvePromptVersion();

  let history = input.history;
  if (!history && input.conversationId) {
    const conversation = await deps.loadHistory({
      organizationId: input.organizationId,
      userId: input.userId,
      conversationId: input.conversationId,
    });
    if (!conversation) {
      throw new HttpError("Conversation not found in this organization", 404, "NOT_FOUND");
    }
    history = conversation.messages;
  }

  const processing = processQuery(input.query, history ?? []);
  const collector = new QueryMetricsCollector({
    userId: input.userId,
    organizationId: input.organizationId,
    knowledgeBaseId: input.knowledgeBaseId,
    queryType: processing.queryType,
    promptVersion,
  });

  const key = buildQueryCacheKey({
    userId: input.userId,
    organizationId: input.organizationId,
    knowledgeBaseId: input.knowledgeBaseId,
    query: processing.normalizedQuery,
    documentId: input.documentId,
    filters: input.filters,
    topK: input.topK,
    retrievalMode: input.retrievalMode,
    model: generationConfig.model,
    promptVersion,
  });

  const cacheEnabled = config.NEXO_QUERY_CACHE_ENABLED && !input.streaming;
  const cached = cacheEnabled
    ? deps.cacheGet(key, input.userId)
    : undefined;

  let result: GenerationResult;
  try {
    if (cached) {
      result = cached;
    } else {
      let firstToken = false;
      collector.mark("generation");
      result = await deps.generate(
        {
          userId: input.userId,
          knowledgeBaseId: input.knowledgeBaseId,
          query: processing.originalQuery,
          documentId: input.documentId,
          filters: input.filters,
          topK: input.topK,
          retrievalMode: input.retrievalMode,
          rerank: input.rerank,
          rerankConfig: input.rerankConfig,
          mmr: input.mmr,
          mmrConfig: input.mmrConfig,
          rewriteConfig: input.rewriteConfig,
          history,
          onToken: input.onToken
            ? (text) => {
                if (!firstToken) {
                  firstToken = true;
                  collector.mark("firstToken");
                }
                input.onToken?.(text);
              }
            : undefined,
          abortSignal: input.abortSignal,
        },
        undefined,
      );
      collector.end("generation");
      if (firstToken) collector.end("firstToken");
      result = {
        ...result,
        answer: normalizeCitationMarkers(result.answer, result.citations),
      };
      if (cacheEnabled) {
        deps.cacheSet(key, result, {
          userId: input.userId,
          organizationId: input.organizationId,
          knowledgeBaseId: input.knowledgeBaseId,
          query: processing.normalizedQuery,
          documentId: input.documentId,
          filters: input.filters,
          topK: input.topK,
          retrievalMode: input.retrievalMode,
          model: generationConfig.model,
          promptVersion,
        });
      }
    }

    if (input.abortSignal?.aborted) {
      throw new HttpError("Generation was stopped", 499, "ABORTED");
    }

    recordQuery(Boolean(cached));
    if (result.usage && !cached) recordGenerationUsage(result.usage);

    const persisted =
      input.persist && input.conversationId
        ? await deps.persist({
            organizationId: input.organizationId,
            userId: input.userId,
            conversationId: input.conversationId,
            query: processing.originalQuery,
            result,
            persistUserMessage: input.persistUserMessage,
          })
        : undefined;

    const metrics = collector.finalize({
      candidateCount: result.retrieval?.candidateCount ?? result.context?.candidateCount ?? 0,
      contextPassageCount: result.context?.selectedCount ?? result.citations.length,
      usage: result.usage,
      cacheHit: Boolean(cached),
    });

    return {
      requestId: collector.requestId,
      processing,
      metrics,
      cached: Boolean(cached),
      ...(input.conversationId ? { conversationId: input.conversationId } : {}),
      ...(persisted ? { persisted } : {}),
      cacheStats: getQueryCacheStats(),
      ...result,
    };
  } catch (error) {
    collector.finalize({
      candidateCount: 0,
      contextPassageCount: 0,
      failed: true,
    });
    throw error;
  }
}
