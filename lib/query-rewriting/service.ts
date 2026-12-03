import { resolveQueryRewriteConfig } from "@/lib/query-rewriting/config";
import { classifyQuery } from "@/lib/query-rewriting/classifier";
import { QueryRewriteError } from "@/lib/query-rewriting/errors";
import { buildSearchQueries, dedupeQueries, isNearDuplicateQuery } from "@/lib/query-rewriting/expansion";
import { logQueryRewrite } from "@/lib/query-rewriting/log";
import {
  buildHistoryText,
  buildQueryRewriteSystemInstruction,
  buildQueryRewriteUserPrompt,
} from "@/lib/query-rewriting/prompt";
import {
  parseRewriteResponse,
  rewriteResponseJsonSchema,
  validateAdditionalQuery,
  validateRewrittenQuery,
} from "@/lib/query-rewriting/schema";
import { createGeminiQueryRewriteClient } from "@/lib/query-rewriting/client";
import type {
  QueryClassification,
  QueryRewriteClient,
  QueryRewriteConfig,
  QueryRewriteDiagnostics,
  QueryRewriteInput,
  QueryRewriteResult,
  QueryTokenUsage,
} from "@/lib/query-rewriting/types";

export interface QueryRewriteDeps {
  client?: QueryRewriteClient;
  config?: Partial<QueryRewriteConfig>;
}

function emptyUsage(): QueryTokenUsage {
  return {
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    estimatedCostUsd: 0,
    estimated: true,
  };
}

function estimateUsage(
  prompt: string,
  completion: string,
  config: QueryRewriteConfig,
): QueryTokenUsage {
  const promptTokens = Math.ceil(prompt.length / 4);
  const completionTokens = Math.ceil(completion.length / 4);
  const totalTokens = promptTokens + completionTokens;
  const estimatedCostUsd =
    (promptTokens / 1_000_000) * config.inputCostPerMillionTokens +
    (completionTokens / 1_000_000) * config.outputCostPerMillionTokens;
  return {
    promptTokens,
    completionTokens,
    totalTokens,
    estimatedCostUsd,
    estimated: true,
  };
}

function diagnostics(params: {
  durationMs: number;
  model: string;
  skipped: boolean;
  usedFallback: boolean;
  fallbackReason?: string;
  usage: QueryTokenUsage;
}): QueryRewriteDiagnostics {
  return {
    durationMs: params.durationMs,
    model: params.model,
    skipped: params.skipped,
    usedFallback: params.usedFallback,
    ...(params.fallbackReason ? { fallbackReason: params.fallbackReason } : {}),
    usage: params.usage,
  };
}

export function directQueryRewrite(
  query: string,
  classification?: QueryClassification,
): QueryRewriteResult {
  const trimmed = query.trim();
  const resolvedClassification = classification ?? classifyQuery(trimmed);
  return {
    originalQuery: trimmed,
    rewrittenQuery: trimmed,
    standaloneQuery: trimmed,
    isFollowUp:
      resolvedClassification.queryType === "follow_up" ||
      resolvedClassification.queryType === "ambiguous" ||
      resolvedClassification.queryType === "clarification",
    resolvedReferences: [],
    clarificationNeeded: resolvedClassification.queryType === "clarification",
    additionalQueries: [],
    searchQueries: trimmed ? [trimmed] : [],
    queryType: resolvedClassification.queryType,
    requiresRewriting: false,
    usedFallback: false,
    classification: resolvedClassification,
    diagnostics: diagnostics({
      durationMs: 0,
      model: "",
      skipped: true,
      usedFallback: false,
      usage: emptyUsage(),
    }),
  };
}

function fallbackResult(params: {
  query: string;
  classification: QueryClassification;
  config: QueryRewriteConfig;
  durationMs: number;
  reason: string;
}): QueryRewriteResult {
  const direct = directQueryRewrite(params.query, params.classification);
  return {
    ...direct,
    requiresRewriting: params.classification.requiresRewriting,
    usedFallback: true,
    fallbackReason: params.reason,
    diagnostics: diagnostics({
      durationMs: params.durationMs,
      model: params.config.model,
      skipped: false,
      usedFallback: true,
      fallbackReason: params.reason,
      usage: emptyUsage(),
    }),
  };
}

function failureReason(error: unknown): string {
  if (error instanceof QueryRewriteError) return error.code;
  return "INTERNAL_ERROR";
}

export function fallbackQueryRewrite(
  query: string,
  reason = "INTERNAL_ERROR",
  config: Partial<QueryRewriteConfig> = {},
): QueryRewriteResult {
  const resolved = resolveQueryRewriteConfig(config);
  return fallbackResult({
    query: query.trim(),
    classification: classifyQuery(query),
    config: resolved,
    durationMs: 0,
    reason,
  });
}

export async function rewriteQuery(
  input: QueryRewriteInput,
  overrides: QueryRewriteDeps = {},
): Promise<QueryRewriteResult> {
  const config = resolveQueryRewriteConfig({ ...overrides.config, ...input.config });
  const query = input.query.trim();

  if (query.length === 0) {
    throw new QueryRewriteError("INVALID_QUERY", "Query must not be empty", false);
  }
  if (query.length > config.maxQueryLength) {
    throw new QueryRewriteError("QUERY_TOO_LONG", "Query is too long", false);
  }

  const classification = classifyQuery(query, input.history);
  if (!config.enabled) {
    logQueryRewrite("skipped", { queryType: classification.queryType });
    return directQueryRewrite(query, classification);
  }

  const shouldInvoke =
    classification.requiresRewriting ||
    (config.enableExpansion && classification.shouldExpand);
  if (!shouldInvoke) {
    logQueryRewrite("skipped", { queryType: classification.queryType });
    return directQueryRewrite(query, classification);
  }

  const started = Date.now();
  logQueryRewrite("started", {
    queryType: classification.queryType,
    model: config.model,
  });

  const historyText = buildHistoryText(
    input.history,
    config.maxHistoryMessages,
    config.maxHistoryCharacters,
  );
  const systemInstruction = buildQueryRewriteSystemInstruction();
  const userPrompt = buildQueryRewriteUserPrompt({
    query,
    historyText,
    maxAdditionalQueries: config.maxAdditionalQueries,
  });

  try {
    const client = overrides.client ?? createGeminiQueryRewriteClient();
    const raw = await client.generate({
      model: config.model,
      systemInstruction,
      userPrompt,
      temperature: config.temperature,
      maxOutputTokens: config.maxOutputTokens,
      requestTimeoutMs: config.requestTimeoutMs,
      responseJsonSchema: rewriteResponseJsonSchema,
      ...(input.abortSignal ? { abortSignal: input.abortSignal } : {}),
    });

    const parsed = parseRewriteResponse(raw);
    const rewrittenQuery = validateRewrittenQuery({
      rewrittenQuery: parsed.rewrittenQuery,
      originalQuery: query,
      historyText,
      maxQueryLength: config.maxQueryLength,
    });

    const validatedAdditional = config.enableExpansion
      ? parsed.additionalQueries
          .map((candidate) =>
            validateAdditionalQuery({
              query: candidate,
              originalQuery: query,
              rewrittenQuery,
              historyText,
              maxQueryLength: config.maxQueryLength,
            }),
          )
          .filter((candidate): candidate is string => candidate !== null)
      : [];
    const additionalQueries = dedupeQueries(
      [rewrittenQuery, ...validatedAdditional],
      config.nearDuplicateThreshold,
    )
      .filter(
        (candidate) =>
          !isNearDuplicateQuery(candidate, rewrittenQuery, config.nearDuplicateThreshold),
      )
      .slice(0, config.maxAdditionalQueries);

    const searchQueries = buildSearchQueries({
      originalQuery: query,
      rewrittenQuery,
      additionalQueries,
      maxSearchQueries: config.maxSearchQueries,
      nearDuplicateThreshold: config.nearDuplicateThreshold,
    });

    const usage = estimateUsage(`${systemInstruction}\n${userPrompt}`, raw, config);
    const durationMs = Date.now() - started;
    let standaloneQuery = rewrittenQuery;
    if (parsed.standaloneQuery) {
      try {
        standaloneQuery = validateRewrittenQuery({
          rewrittenQuery: parsed.standaloneQuery,
          originalQuery: query,
          historyText,
          maxQueryLength: config.maxQueryLength,
        });
      } catch {
        standaloneQuery = rewrittenQuery;
      }
    }

    const allowedText = `${query}\n${historyText}`.toLowerCase();
    const resolvedReferences = parsed.resolvedReferences.filter((reference) =>
      allowedText.includes(reference.toLowerCase()),
    );

    const result: QueryRewriteResult = {
      originalQuery: query,
      rewrittenQuery,
      standaloneQuery,
      isFollowUp:
        parsed.isFollowUp ??
        (parsed.queryType === "follow_up" ||
          parsed.queryType === "ambiguous" ||
          parsed.queryType === "clarification"),
      resolvedReferences,
      clarificationNeeded:
        parsed.clarificationNeeded ?? parsed.queryType === "clarification",
      additionalQueries,
      searchQueries,
      queryType: parsed.queryType,
      requiresRewriting: parsed.requiresRewriting || classification.requiresRewriting,
      usedFallback: false,
      classification,
      diagnostics: diagnostics({
        durationMs,
        model: config.model,
        skipped: false,
        usedFallback: false,
        usage,
      }),
    };

    logQueryRewrite("completed", {
      queryType: result.queryType,
      durationMs,
      model: config.model,
      usedFallback: false,
      additionalQueries: additionalQueries.length,
      promptTokens: usage.promptTokens,
      completionTokens: usage.completionTokens,
      estimatedCostUsd: usage.estimatedCostUsd,
    });

    return result;
  } catch (error) {
    const reason = failureReason(error);
    const durationMs = Date.now() - started;
    logQueryRewrite("fallback", {
      queryType: classification.queryType,
      durationMs,
      model: config.model,
      usedFallback: true,
      fallbackReason: reason,
    });
    return fallbackResult({
      query,
      classification,
      config,
      durationMs,
      reason,
    });
  }
}

export const rewriteUserQuery = rewriteQuery;
