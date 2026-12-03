import { defaultRerankConfig, resolveRerankConfig } from "@/lib/reranking/config";
import { RerankError, toRerankError } from "@/lib/reranking/errors";
import { logRerank } from "@/lib/reranking/log";
import { createRerankProvider } from "@/lib/reranking/provider";
import type {
  RerankConfig,
  RerankDeps,
  RerankDiagnostics,
  RerankInput,
  RerankProvider,
  RerankProviderResponse,
  RerankResult,
  RerankUsage,
} from "@/lib/reranking/types";
import type { RetrievedChunk } from "@/lib/retrieval/types";

interface PreparedCandidate {
  chunk: RetrievedChunk;
  text: string;
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new RerankError("ABORTED", "Rerank request was cancelled", false));
      return;
    }

    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      cleanup();
      reject(new RerankError("ABORTED", "Rerank request was cancelled", false));
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);

    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

const defaultDeps: RerankDeps = {
  createProvider: (config) =>
    createRerankProvider(config.provider, { apiKey: process.env.COHERE_API_KEY }),
  sleep: defaultSleep,
};

export function dedupeRerankCandidates(chunks: RetrievedChunk[]): RetrievedChunk[] {
  const seen = new Set<string>();
  const result: RetrievedChunk[] = [];
  for (const chunk of chunks) {
    if (!chunk.chunkId || seen.has(chunk.chunkId)) continue;
    seen.add(chunk.chunkId);
    result.push(chunk);
  }
  return result;
}

export function prepareRerankCandidates(
  chunks: RetrievedChunk[],
  maxDocumentCharacters: number,
): PreparedCandidate[] {
  const prepared: PreparedCandidate[] = [];
  for (const chunk of chunks) {
    const text = chunk.content.trim().slice(0, maxDocumentCharacters);
    if (!text) continue;
    prepared.push({ chunk, text });
  }
  return prepared;
}

export function estimateRerankCost(
  usage: RerankUsage,
  config: RerankConfig,
  assumeSearchUnit = false,
): number {
  const hasUsage =
    usage.searchUnits !== undefined ||
    usage.inputTokens !== undefined ||
    usage.outputTokens !== undefined;
  const searchUnits = usage.searchUnits ?? (assumeSearchUnit && !hasUsage ? 1 : undefined);
  let cost = 0;
  if (searchUnits !== undefined) {
    cost += (searchUnits / 1000) * config.searchCostPerThousandUnits;
  }
  if (usage.inputTokens !== undefined) {
    cost += (usage.inputTokens / 1_000_000) * config.inputCostPerMillionTokens;
  }
  if (usage.outputTokens !== undefined) {
    cost += (usage.outputTokens / 1_000_000) * config.outputCostPerMillionTokens;
  }
  return Number(cost.toFixed(8));
}

function validateProviderResults(
  response: RerankProviderResponse,
  sentCount: number,
): { ok: true; scored: Array<{ index: number; score: number }>; partial: boolean } | { ok: false } {
  if (!Array.isArray(response.results) || response.results.length === 0) {
    return { ok: false };
  }

  const seen = new Set<number>();
  const scored: Array<{ index: number; score: number }> = [];
  for (const result of response.results) {
    if (!Number.isInteger(result.index) || result.index < 0 || result.index >= sentCount) {
      return { ok: false };
    }
    if (seen.has(result.index)) return { ok: false };
    if (!Number.isFinite(result.relevanceScore) || result.relevanceScore < 0 || result.relevanceScore > 1) {
      return { ok: false };
    }
    seen.add(result.index);
    scored.push({ index: result.index, score: result.relevanceScore });
  }

  return { ok: true, scored, partial: scored.length < sentCount };
}

function assembleResults(
  candidates: RetrievedChunk[],
  prepared: PreparedCandidate[],
  scored: Array<{ index: number; score: number }>,
  topN: number,
  provider: string,
  model: string,
): RetrievedChunk[] {
  const candidateIndex = new Map(candidates.map((chunk, index) => [chunk.chunkId, index]));
  const scoredIds = new Set(scored.map((item) => prepared[item.index]!.chunk.chunkId));
  const ordered: RetrievedChunk[] = [];

  for (const item of [...scored].sort((a, b) => b.score - a.score || a.index - b.index)) {
    const chunk = prepared[item.index]!.chunk;
    ordered.push({
      ...chunk,
      score: item.score,
      rerank: {
        score: item.score,
        rank: ordered.length + 1,
        provider,
        model,
        previousScore: chunk.score,
        previousRank: (candidateIndex.get(chunk.chunkId) ?? 0) + 1,
      },
    });
  }

  for (const chunk of candidates) {
    if (!scoredIds.has(chunk.chunkId)) ordered.push(chunk);
  }

  return ordered.slice(0, topN);
}

function diagnosticsBase(
  config: RerankConfig,
  candidateCount: number,
  deduplicatedCount: number,
  cappedCount: number,
): RerankDiagnostics {
  return {
    enabled: config.enabled,
    attempted: false,
    provider: config.enabled ? config.provider : "disabled",
    model: config.model,
    candidateCount,
    deduplicatedCount,
    cappedCount,
    sentCount: 0,
    rerankedCount: 0,
    unscoredCount: 0,
    resultCount: 0,
    inputCharacters: 0,
    durationMs: 0,
    providerDurationMs: 0,
    retryCount: 0,
    partial: false,
    fallbackUsed: false,
    degraded: false,
    usage: {},
    estimatedCostUsd: 0,
  };
}

export async function rerankChunks(
  input: RerankInput,
  overrides: Partial<RerankDeps> = {},
): Promise<RerankResult> {
  const deps: RerankDeps = { ...defaultDeps, ...overrides };
  const started = Date.now();
  const candidateCount = input.chunks.length;

  let config: RerankConfig;
  let configError: RerankError | undefined;
  try {
    config = resolveRerankConfig(input.config);
  } catch {
    config = { ...defaultRerankConfig, enabled: false };
    configError = new RerankError("CONFIGURATION_ERROR", "Invalid rerank configuration", false);
  }

  const topN = Math.min(Math.max(1, input.topN ?? config.topN), config.maxCandidates);
  const deduplicated = dedupeRerankCandidates(input.chunks);
  const candidates = deduplicated.slice(0, config.maxCandidates);
  const base = diagnosticsBase(config, candidateCount, deduplicated.length, candidates.length);
  const logFields = {
    knowledgeBaseId: input.knowledgeBaseId ?? candidates[0]?.knowledgeBaseId,
    organizationId: input.organizationId ?? candidates[0]?.organizationId,
  };

  if (configError) {
    const results = deduplicated.slice(0, topN);
    const diagnostics = {
      ...base,
      resultCount: results.length,
      durationMs: Date.now() - started,
      fallbackUsed: true,
      degraded: true,
      failureCode: configError.code,
    };
    logRerank({ ...logFields, diagnostics });
    return { results, diagnostics };
  }

  if (!config.enabled) {
    const results = deduplicated.slice(0, topN);
    const diagnostics = {
      ...base,
      resultCount: results.length,
      durationMs: Date.now() - started,
    };
    logRerank({ ...logFields, diagnostics });
    return { results, diagnostics };
  }

  if (candidates.length === 0) {
    const diagnostics = {
      ...base,
      durationMs: Date.now() - started,
    };
    logRerank({ ...logFields, diagnostics });
    return { results: [], diagnostics };
  }

  const query = input.query.trim().slice(0, config.maxQueryCharacters);
  if (!query) {
    const results = candidates.slice(0, topN);
    const diagnostics = {
      ...base,
      resultCount: results.length,
      unscoredCount: candidates.length,
      durationMs: Date.now() - started,
      fallbackUsed: true,
      degraded: true,
      failureCode: "INVALID_REQUEST",
    };
    logRerank({ ...logFields, diagnostics });
    return { results, diagnostics };
  }

  const prepared = prepareRerankCandidates(candidates, config.maxDocumentCharacters);
  if (prepared.length === 0) {
    const results = candidates.slice(0, topN);
    const diagnostics = {
      ...base,
      resultCount: results.length,
      unscoredCount: candidates.length,
      durationMs: Date.now() - started,
      fallbackUsed: true,
      degraded: true,
      failureCode: "EMPTY_CANDIDATES",
    };
    logRerank({ ...logFields, diagnostics });
    return { results, diagnostics };
  }

  const inputCharacters = query.length + prepared.reduce((sum, item) => sum + item.text.length, 0);

  let provider: RerankProvider;
  try {
    provider = deps.provider ?? deps.createProvider(config);
  } catch (error) {
    const failure = toRerankError(error);
    const results = candidates.slice(0, topN);
    const diagnostics = {
      ...base,
      sentCount: prepared.length,
      inputCharacters,
      unscoredCount: candidates.length,
      resultCount: results.length,
      durationMs: Date.now() - started,
      fallbackUsed: true,
      degraded: true,
      failureCode: failure.code,
    };
    logRerank({ ...logFields, diagnostics });
    return { results, diagnostics };
  }

  let response: RerankProviderResponse | undefined;
  let failure: RerankError | undefined;
  let retryCount = 0;
  let providerDurationMs = 0;
  let attempt = 0;

  while (true) {
    const attemptStarted = Date.now();
    try {
      response = await provider.rerank({
        model: config.model,
        query,
        documents: prepared.map((item) => item.text),
        topN: prepared.length,
        maxTokensPerDocument: config.maxTokensPerDocument,
        timeoutMs: config.timeoutMs,
        baseUrl: config.baseUrl,
        ...(input.signal ? { signal: input.signal } : {}),
      });
      providerDurationMs += Date.now() - attemptStarted;
      break;
    } catch (error) {
      providerDurationMs += Date.now() - attemptStarted;
      const rerankError = toRerankError(error);
      if (!rerankError.retryable || attempt >= config.maxRetries || input.signal?.aborted) {
        failure = rerankError;
        break;
      }
      attempt += 1;
      retryCount += 1;
      try {
        await deps.sleep(config.retryDelayMs * 2 ** (attempt - 1), input.signal);
      } catch (sleepError) {
        failure = toRerankError(sleepError);
        break;
      }
    }
  }

  const responseUsage = response?.usage ?? {};
  const failureCostUsd = estimateRerankCost(responseUsage, config);
  const estimatedCostUsd = estimateRerankCost(responseUsage, config, true);

  if (failure || !response) {
    const results = candidates.slice(0, topN);
    const diagnostics = {
      ...base,
      attempted: true,
      provider: provider.name,
      sentCount: prepared.length,
      inputCharacters,
      unscoredCount: candidates.length,
      resultCount: results.length,
      durationMs: Date.now() - started,
      providerDurationMs,
      retryCount,
      fallbackUsed: true,
      degraded: true,
      failureCode: failure?.code ?? "PROVIDER_UNAVAILABLE",
      usage: responseUsage,
      estimatedCostUsd: failureCostUsd,
    };
    logRerank({ ...logFields, diagnostics });
    return { results, diagnostics };
  }

  const validation = validateProviderResults(response, prepared.length);
  if (!validation.ok) {
    const results = candidates.slice(0, topN);
    const diagnostics = {
      ...base,
      attempted: true,
      provider: provider.name,
      sentCount: prepared.length,
      inputCharacters,
      unscoredCount: candidates.length,
      resultCount: results.length,
      durationMs: Date.now() - started,
      providerDurationMs,
      retryCount,
      fallbackUsed: true,
      degraded: true,
      failureCode: "INVALID_RESPONSE",
      usage: responseUsage,
      estimatedCostUsd: failureCostUsd,
    };
    logRerank({ ...logFields, diagnostics });
    return { results, diagnostics };
  }

  const results = assembleResults(
    candidates,
    prepared,
    validation.scored,
    topN,
    provider.name,
    config.model,
  );

  const diagnostics = {
    ...base,
    attempted: true,
    provider: provider.name,
    sentCount: prepared.length,
    rerankedCount: validation.scored.length,
    unscoredCount: candidates.length - validation.scored.length,
    resultCount: results.length,
    inputCharacters,
    durationMs: Date.now() - started,
    providerDurationMs,
    retryCount,
    partial: validation.partial,
    degraded: validation.partial,
    usage: responseUsage,
    estimatedCostUsd,
  };
  logRerank({ ...logFields, diagnostics });
  return { results, diagnostics };
}
