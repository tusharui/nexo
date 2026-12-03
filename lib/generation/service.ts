import { hybridRetrieve } from "@/lib/retrieval/hybrid";
import { multiQueryHybridRetrieve } from "@/lib/retrieval/multi-query";
import { fuseRankedLists } from "@/lib/retrieval/rrf";
import { resolveRerankConfig } from "@/lib/reranking/config";
import { rerankChunks } from "@/lib/reranking/service";
import { resolveMMRConfig } from "@/lib/mmr/config";
import { mmrSelect } from "@/lib/mmr/service";
import { GenerationError } from "@/lib/generation/errors";
import { resolveGenerationConfig } from "@/lib/generation/config";
import { createGenerationProvider } from "@/lib/generation/provider";
import { resolvePromptVersion } from "@/lib/prompts/registry";
import { logStructured } from "@/lib/observability/log";
import {
  buildGroundedSystemInstruction,
  buildGroundedUserPrompt,
} from "@/lib/grounding/prompt";
import { groundedResponseJsonSchema, groundedResponseSchema } from "@/lib/grounding/schema";
import { groundAnswer } from "@/lib/grounding/service";
import { resolveGroundingConfig } from "@/lib/grounding/config";
import { prepareGenerationContext } from "@/lib/context/service";
import { resolveContextConfig } from "@/lib/context/config";
import { fallbackQueryRewrite } from "@/lib/query-rewriting/service";
import { contextualizeQuery } from "@/lib/conversation/service";
import type { QueryRewriteConfig, QueryRewriteResult } from "@/lib/query-rewriting/types";
import type { RerankConfig, RerankDiagnostics } from "@/lib/reranking/types";
import type { MMRConfig, MMRDiagnostics } from "@/lib/mmr/types";
import type { ContextConfig, ContextDiagnostics, ContextTokenUsage } from "@/lib/context/types";
import type { GroundingConfig } from "@/lib/grounding/types";
import type { GroundedResponse } from "@/lib/grounding/schema";
import type {
  GenerationConfig,
  GenerationResult,
  TokenUsage,
} from "@/lib/generation/types";
import type {
  RetrievedChunk,
  RetrievalFilters,
  RetrievalMode,
  RetrievalQueryInput,
} from "@/lib/retrieval/types";

export type GenerationRetriever = (
  input: RetrievalQueryInput,
) => Promise<{ results: RetrievedChunk[] }>;

export type MultiQueryGenerationRetriever = (
  input: RetrievalQueryInput,
  queries: string[],
) => Promise<{ results: RetrievedChunk[] }>;

export interface GenerationDeps {
  retrieve: GenerationRetriever;
  retrieveMany?: MultiQueryGenerationRetriever;
  rerank: typeof rerankChunks;
  rerankConfig: Partial<RerankConfig>;
  mmr: typeof mmrSelect;
  mmrConfig: Partial<MMRConfig>;
  contextConfig: Partial<ContextConfig>;
  groundingConfig: Partial<GroundingConfig>;
  rewrite: (input: {
    query: string;
    history?: Array<{ role: "user" | "assistant"; content: string }>;
    config?: Partial<QueryRewriteConfig>;
    abortSignal?: AbortSignal;
  }) => Promise<QueryRewriteResult>;
  client: {
    readonly usage?: TokenUsage;
    generate(params: {
      model: string;
      systemInstruction: string;
      userPrompt: string;
      temperature: number;
      maxOutputTokens: number;
      requestTimeoutMs: number;
      responseJsonSchema?: unknown;
      abortSignal?: AbortSignal;
      maxRetries?: number;
      retryDelayMs?: number;
    }): Promise<string>;
    stream(params: {
      model: string;
      systemInstruction: string;
      userPrompt: string;
      temperature: number;
      maxOutputTokens: number;
      requestTimeoutMs: number;
      responseJsonSchema?: unknown;
      abortSignal?: AbortSignal;
      maxRetries?: number;
      retryDelayMs?: number;
      onToken: (text: string) => void;
    }): Promise<string>;
  };
  config: Partial<GenerationConfig>;
}

const defaultDeps: GenerationDeps = {
  retrieve: hybridRetrieve,
  retrieveMany: (input, queries) =>
    multiQueryHybridRetrieve(
      { ...input, queries },
      { maxQueries: Math.max(1, queries.length) },
    ),
  rerank: rerankChunks,
  rerankConfig: {},
  mmr: mmrSelect,
  mmrConfig: {},
  contextConfig: {},
  groundingConfig: {},
  rewrite: (input) =>
    contextualizeQuery({
      query: input.query,
      ...(input.history ? { history: input.history } : {}),
      ...(input.config ? { rewriteConfig: input.config } : {}),
      ...(input.abortSignal ? { abortSignal: input.abortSignal } : {}),
    }),
  client: createGenerationProvider(resolveGenerationConfig().provider),
  config: {},
};

const ABSTENTION_ANSWER =
  "I couldn't find enough information in your uploaded documents to answer this question.";

function logFallback(stage: string, error: unknown): void {
  logStructured("generation.fallback", {
    stage,
    reason: error instanceof Error ? error.message.slice(0, 200) : "unknown",
  });
}

function uniqueQueries(queries: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const query of queries) {
    const trimmed = query.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

async function retrieveAcrossQueries(
  deps: GenerationDeps,
  input: RetrievalQueryInput,
  queries: string[],
  finalTopK: number,
): Promise<{ results: RetrievedChunk[] }> {
  const searchQueries = uniqueQueries(queries);
  if (searchQueries.length === 0) {
    return deps.retrieve(input);
  }
  if (searchQueries.length === 1) {
    return deps.retrieve({ ...input, query: searchQueries[0]! });
  }
  if (deps.retrieveMany) {
    return deps.retrieveMany(input, searchQueries);
  }

  const settled = await Promise.allSettled(
    searchQueries.map((query) => deps.retrieve({ ...input, query })),
  );
  const successes = settled
    .filter(
      (entry): entry is PromiseFulfilledResult<{ results: RetrievedChunk[] }> =>
        entry.status === "fulfilled",
    )
    .map((entry) => entry.value);

  if (successes.length === 0) {
    const firstError = settled.find(
      (entry): entry is PromiseRejectedResult => entry.status === "rejected",
    )?.reason;
    throw firstError ?? new Error("All query retrievals failed");
  }
  if (successes.length === 1) {
    return successes[0]!;
  }

  return {
    results: fuseRankedLists({
      rankings: successes.map((success) => ({ chunks: success.results })),
      finalTopK,
    }),
  };
}

export async function generateGroundedAnswer(
  params: {
    userId: string;
    knowledgeBaseId: string;
    query: string;
    documentId?: string;
    filters?: RetrievalFilters;
    topK?: number;
    retrievalMode?: RetrievalMode;
    rerank?: boolean;
    rerankConfig?: Partial<RerankConfig>;
    mmr?: boolean;
    mmrConfig?: Partial<MMRConfig>;
    contextConfig?: Partial<ContextConfig>;
    grounding?: boolean;
    groundingConfig?: Partial<GroundingConfig>;
    history?: Array<{ role: "user" | "assistant"; content: string }>;
    rewriteConfig?: Partial<QueryRewriteConfig>;
    onToken?: (text: string) => void;
    abortSignal?: AbortSignal;
    overrides?: Partial<GenerationDeps>;
  },
  overrides?: Partial<GenerationDeps>,
): Promise<GenerationResult> {
  const deps: GenerationDeps = { ...defaultDeps, ...overrides, ...params.overrides };
  const config = resolveGenerationConfig(deps.config);
  const promptVersion = resolvePromptVersion();

  let rerankConfig: RerankConfig;
  try {
    rerankConfig = resolveRerankConfig({
      ...deps.rerankConfig,
      ...params.rerankConfig,
      ...(params.rerank !== undefined ? { enabled: params.rerank } : {}),
    });
  } catch (error) {
    logFallback("rerank_config", error);
    rerankConfig = resolveRerankConfig({ enabled: false });
  }

  let mmrConfig: MMRConfig;
  try {
    mmrConfig = resolveMMRConfig({
      ...deps.mmrConfig,
      ...params.mmrConfig,
      ...(params.mmr !== undefined ? { enabled: params.mmr } : {}),
    });
  } catch (error) {
    logFallback("mmr_config", error);
    mmrConfig = resolveMMRConfig({ enabled: false });
  }

  let contextConfig: ContextConfig;
  try {
    contextConfig = resolveContextConfig({
      maxContextCharacters: config.maxContextCharacters,
      maxOutputTokens: config.maxOutputTokens,
      ...deps.contextConfig,
      ...params.contextConfig,
    });
  } catch (error) {
    logFallback("context_config", error);
    contextConfig = resolveContextConfig({ enabled: false });
  }

  let groundingConfig: GroundingConfig;
  try {
    groundingConfig = resolveGroundingConfig({
      ...deps.groundingConfig,
      ...params.groundingConfig,
      ...(params.grounding !== undefined ? { enabled: params.grounding } : {}),
    });
  } catch (error) {
    logFallback("grounding_config", error);
    groundingConfig = resolveGroundingConfig({ enabled: false });
  }

  if (
    (overrides?.retrieve || params.overrides?.retrieve) &&
    !(overrides?.retrieveMany || params.overrides?.retrieveMany)
  ) {
    deps.retrieveMany = undefined;
  }

  let queryRewrite: QueryRewriteResult;
  try {
    queryRewrite = await deps.rewrite({
      query: params.query,
      ...(params.history ? { history: params.history } : {}),
      ...(params.rewriteConfig ? { config: params.rewriteConfig } : {}),
      ...(params.abortSignal ? { abortSignal: params.abortSignal } : {}),
    });
  } catch (error) {
    logFallback("query_rewrite", error);
    queryRewrite = fallbackQueryRewrite(
      params.query,
      "REWRITE_FAILED",
      params.rewriteConfig,
    );
  }

  const searchQueries =
    queryRewrite.searchQueries.length > 0
      ? queryRewrite.searchQueries
      : [queryRewrite.rewrittenQuery || params.query];
  const finalTopK = params.topK ?? (mmrConfig.enabled ? mmrConfig.finalTopK : 5);
  const candidateTopK = Math.max(
    finalTopK,
    mmrConfig.enabled ? mmrConfig.candidateTopK : finalTopK,
    rerankConfig.enabled ? rerankConfig.maxCandidates : finalTopK,
  );

  const retrieval = await retrieveAcrossQueries(
    deps,
    {
      userId: params.userId,
      query: params.query,
      knowledgeBaseId: params.knowledgeBaseId,
      filters: { ...(params.filters ?? {}), ...(params.documentId ? { documentId: params.documentId } : {}) },
      config: { topK: candidateTopK },
      mode: params.retrievalMode,
      hybridConfig: {
        denseTopK: candidateTopK,
        keywordTopK: Math.min(100, Math.max(10, candidateTopK * 2)),
        finalTopK: candidateTopK,
      },
      ...(params.abortSignal ? { signal: params.abortSignal } : {}),
    },
    searchQueries,
    candidateTopK,
  );

  let results = retrieval.results;
  let rerankDiagnostics: RerankDiagnostics | undefined;
  let mmrDiagnostics: MMRDiagnostics | undefined;
  const retrievalQuery = queryRewrite.rewrittenQuery || searchQueries[0] || params.query;

  if (rerankConfig.enabled) {
    try {
      const reranked = await deps.rerank({
        query: retrievalQuery,
        chunks: retrieval.results,
        topN: mmrConfig.enabled ? candidateTopK : finalTopK,
        config: rerankConfig,
        knowledgeBaseId: params.knowledgeBaseId,
        ...(retrieval.results[0]?.organizationId
          ? { organizationId: retrieval.results[0].organizationId }
          : {}),
        ...(params.abortSignal ? { signal: params.abortSignal } : {}),
      });
      results = reranked.results;
      rerankDiagnostics = reranked.diagnostics;
    } catch (error) {
      logFallback("rerank", error);
      results = retrieval.results;
    }
  }

  if (mmrConfig.enabled) {
    try {
      const diversified = await deps.mmr({
        query: retrievalQuery,
        chunks: results,
        topK: finalTopK,
        config: mmrConfig,
        knowledgeBaseId: params.knowledgeBaseId,
        ...(results[0]?.organizationId
          ? { organizationId: results[0].organizationId }
          : {}),
      });
      results = diversified.results;
      mmrDiagnostics = diversified.diagnostics;
    } catch (error) {
      logFallback("mmr", error);
      results = results.slice(0, finalTopK);
    }
  } else {
    results = results.slice(0, finalTopK);
  }

  const context = prepareGenerationContext({
    question: params.query,
    ...(queryRewrite.standaloneQuery ? { contextualizedQuery: queryRewrite.standaloneQuery } : {}),
    chunks: results,
    history: params.history,
    config: contextConfig,
  });

  const contextDiagnostics: ContextDiagnostics = context.diagnostics;
  const contextTokens: ContextTokenUsage = context.tokenUsage;

  if (context.sources.length === 0) {
    return {
      answer: ABSTENTION_ANSWER,
      citations: [],
      insufficientContext: true,
      queryRewrite,
      ...(rerankDiagnostics ? { rerank: rerankDiagnostics } : {}),
      ...(mmrDiagnostics ? { mmr: mmrDiagnostics } : {}),
      context: contextDiagnostics,
      contextTokens,
      promptVersion,
      ...(deps.client.usage ? { usage: deps.client.usage } : {}),
      retrieval: {
        searchQueries,
        candidateCount: retrieval.results.length,
        mode: params.retrievalMode,
      },
    };
  }

  const generateParams = {
    model: config.model,
    systemInstruction: buildGroundedSystemInstruction(promptVersion),
    userPrompt: buildGroundedUserPrompt({
      question: params.query,
      contextText: context.contextText,
      history: context.history,
      maxConflicts: groundingConfig.maxConflicts,
    }, promptVersion),
    responseJsonSchema: groundedResponseJsonSchema,
    temperature: config.temperature,
    maxOutputTokens: config.maxOutputTokens,
    requestTimeoutMs: config.requestTimeoutMs,
    abortSignal: params.abortSignal,
    maxRetries: config.maxRetries,
    retryDelayMs: config.retryDelayMs,
  };

  const raw = params.onToken
    ? await deps.client.stream({ ...generateParams, onToken: params.onToken }).catch((error: unknown) => {
        if (error instanceof GenerationError) throw error;
        throw new GenerationError("GEMINI_ERROR", "Grounded generation failed", true);
      })
    : await deps.client.generate(generateParams).catch((error: unknown) => {
        if (error instanceof GenerationError) throw error;
        throw new GenerationError("GEMINI_ERROR", "Grounded generation failed", true);
      });

  let parsed: GroundedResponse;
  try {
    parsed = groundedResponseSchema.parse(JSON.parse(raw));
  } catch (error) {
    logFallback("response_validation", error);
    return {
      answer: ABSTENTION_ANSWER,
      citations: [],
      insufficientContext: true,
      queryRewrite,
      ...(rerankDiagnostics ? { rerank: rerankDiagnostics } : {}),
      ...(mmrDiagnostics ? { mmr: mmrDiagnostics } : {}),
      context: contextDiagnostics,
      contextTokens,
      grounding: {
        enabled: groundingConfig.enabled,
        sourceCount: context.sources.length,
        citationCount: 0,
        rejectedCitationCount: 0,
        rejectedSourceIds: [],
        conflictCount: 0,
        rejectedConflictCount: 0,
        confidence: "low",
        abstained: true,
        abstentionReason: "INVALID_RESPONSE",
      },
      promptVersion,
      ...(deps.client.usage ? { usage: deps.client.usage } : {}),
      retrieval: {
        searchQueries,
        candidateCount: retrieval.results.length,
        mode: params.retrievalMode,
      },
    };
  }

  const grounded = groundAnswer({
    answer: parsed.answer,
    citations: parsed.citations,
    insufficientContext: parsed.insufficient_context,
    conflicts: parsed.conflicts,
    confidence: parsed.confidence,
    sources: context.sources.map((source) => ({
      sourceId: source.sourceId,
      chunkId: source.chunkId,
      documentId: source.documentId,
      documentName: source.documentName,
      content: source.content,
      ...(source.pageNumber !== undefined ? { pageNumber: source.pageNumber } : {}),
    })),
    config: groundingConfig,
  });

  return {
    answer: grounded.answer,
    citations: grounded.citations,
    insufficientContext: grounded.insufficientContext,
    conflicts: grounded.conflicts,
    queryRewrite,
    ...(rerankDiagnostics ? { rerank: rerankDiagnostics } : {}),
    ...(mmrDiagnostics ? { mmr: mmrDiagnostics } : {}),
    context: contextDiagnostics,
    contextTokens,
    grounding: grounded.diagnostics,
    promptVersion,
    ...(deps.client.usage ? { usage: deps.client.usage } : {}),
    retrieval: {
      searchQueries,
      candidateCount: retrieval.results.length,
      mode: params.retrievalMode,
    },
  };
}
