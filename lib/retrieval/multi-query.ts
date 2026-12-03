import { dedupeQueries } from "@/lib/query-rewriting/expansion";
import { resolveHybridRetrievalConfig } from "@/lib/retrieval/config";
import { RetrievalError } from "@/lib/retrieval/errors";
import { hybridRetrieve } from "@/lib/retrieval/hybrid";
import { logMultiQueryRetrieval } from "@/lib/retrieval/log";
import { fuseRankedLists } from "@/lib/retrieval/rrf";
import type {
  MultiQueryRunDiagnostics,
  RetrievalDiagnostics,
  RetrievalQueryInput,
  RetrievalResult,
} from "@/lib/retrieval/types";

export interface MultiQueryRetrievalInput extends RetrievalQueryInput {
  queries: string[];
}

export interface MultiQueryRetrievalDeps {
  retrieve: typeof hybridRetrieve;
  maxQueries: number;
}

const defaultDeps: MultiQueryRetrievalDeps = {
  retrieve: hybridRetrieve,
  maxQueries: 4,
};

interface TimedResult {
  durationMs: number;
  result: RetrievalResult;
}

function failureCode(error: unknown): string {
  if (error instanceof RetrievalError) return error.code;
  return "INTERNAL_ERROR";
}

function aggregateMethodDiagnostics(
  runs: Array<{ diagnostics: RetrievalDiagnostics }>,
  method: "dense" | "keyword",
): RetrievalDiagnostics["dense"] {
  const items = runs.map((run) => run.diagnostics[method]);
  return {
    attempted: items.some((item) => item.attempted),
    succeeded: items.some((item) => item.succeeded),
    durationMs: items.reduce((sum, item) => sum + item.durationMs, 0),
    resultCount: items.reduce((sum, item) => sum + item.resultCount, 0),
    filteredOutCount: items.reduce((sum, item) => sum + item.filteredOutCount, 0),
    ...(items.find((item) => item.failureCode)?.failureCode
      ? { failureCode: items.find((item) => item.failureCode)?.failureCode }
      : {}),
  };
}

export async function multiQueryHybridRetrieve(
  input: MultiQueryRetrievalInput,
  overrides: Partial<MultiQueryRetrievalDeps> = {},
): Promise<RetrievalResult> {
  const deps: MultiQueryRetrievalDeps = { ...defaultDeps, ...overrides };
  const maxQueries = Math.max(1, Math.floor(deps.maxQueries));
  const queries = dedupeQueries(
    input.queries.map((query) => query.trim()).filter(Boolean),
    0.92,
  ).slice(0, maxQueries);

  if (queries.length === 0) {
    throw new RetrievalError("INVALID_QUERY", "At least one search query is required", false);
  }

  const { queries: _ignored, ...baseInput } = input;
  const config = resolveHybridRetrievalConfig({
    ...input.hybridConfig,
    ...(input.mode ? { mode: input.mode } : {}),
  });
  const started = Date.now();

  const settled = await Promise.allSettled(
    queries.map(async (query) => {
      const queryStarted = Date.now();
      const result = await deps.retrieve({ ...baseInput, query });
      return { durationMs: Date.now() - queryStarted, result } satisfies TimedResult;
    }),
  );

  const successes: Array<{ index: number; durationMs: number; result: RetrievalResult }> = [];
  const queryDiagnostics: MultiQueryRunDiagnostics["queries"] = [];
  const failures: RetrievalDiagnostics["failures"] = [];

  settled.forEach((entry, index) => {
    if (entry.status === "fulfilled") {
      successes.push({ index, durationMs: entry.value.durationMs, result: entry.value.result });
      queryDiagnostics.push({
        index,
        durationMs: entry.value.durationMs,
        resultCount: entry.value.result.results.length,
      });
      return;
    }
    const code = failureCode(entry.reason);
    queryDiagnostics.push({ index, durationMs: 0, resultCount: 0, failureCode: code });
    failures.push({ method: "dense", code });
  });

  const totalDurationMs = Date.now() - started;

  if (successes.length === 0) {
    const firstError = settled.find(
      (entry): entry is PromiseRejectedResult => entry.status === "rejected",
    )?.reason;
    if (firstError instanceof RetrievalError && !firstError.retryable) throw firstError;
    throw new RetrievalError("SEARCH_FAILED", "All query retrievals failed", true);
  }

  const rrfStarted = Date.now();
  const results =
    successes.length === 1
      ? successes[0]!.result.results.slice(0, config.finalTopK)
      : fuseRankedLists({
          rankings: successes.map((success) => ({ chunks: success.result.results })),
          rrfConstant: config.rrfConstant,
          finalTopK: config.finalTopK,
        });
  const rrfDurationMs = Date.now() - rrfStarted;

  const multiQuery: MultiQueryRunDiagnostics = {
    queryCount: queries.length,
    succeededCount: successes.length,
    failedCount: queries.length - successes.length,
    resultCount: results.length,
    durationMs: totalDurationMs,
    rrfDurationMs,
    queries: queryDiagnostics,
  };

  const baseDiagnostics = successes[0]!.result.diagnostics;
  const diagnostics: RetrievalDiagnostics = {
    mode: baseDiagnostics.mode,
    totalDurationMs,
    embeddingDurationMs: successes.reduce(
      (sum, success) => sum + (success.result.diagnostics.embeddingDurationMs ?? 0),
      0,
    ),
    dense: aggregateMethodDiagnostics(
      successes.map((success) => success.result),
      "dense",
    ),
    keyword: aggregateMethodDiagnostics(
      successes.map((success) => success.result),
      "keyword",
    ),
    rrfDurationMs,
    multiQuery,
    fusedCount: results.length,
    degraded: failures.length > 0,
    failures,
  };

  logMultiQueryRetrieval({
    knowledgeBaseId: input.knowledgeBaseId,
    organizationId: results[0]?.organizationId ?? "",
    diagnostics: multiQuery,
    degraded: diagnostics.degraded,
  });

  return { results, diagnostics };
}

export const hybridRetrieveMultiQuery = multiQueryHybridRetrieve;
