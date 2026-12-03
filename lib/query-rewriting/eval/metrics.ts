import type { QueryRewriteResult } from "@/lib/query-rewriting/types";
import type { EvalMetrics } from "@/lib/retrieval/eval/metrics";

export interface QueryRewriteUsageSummary {
  cases: number;
  modelCalls: number;
  fallbackCount: number;
  skippedCount: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  totalTokens: number;
  totalCostUsd: number;
  averageLatencyMs: number;
  averageCostPerRewrittenQueryUsd: number;
  averageTokensPerRewrittenQuery: number;
}

export function summarizeQueryRewriteUsage(
  results: QueryRewriteResult[],
): QueryRewriteUsageSummary {
  const modelCalls = results.filter((result) => !result.diagnostics.skipped).length;
  const totalPromptTokens = results.reduce(
    (sum, result) => sum + result.diagnostics.usage.promptTokens,
    0,
  );
  const totalCompletionTokens = results.reduce(
    (sum, result) => sum + result.diagnostics.usage.completionTokens,
    0,
  );
  const totalTokens = results.reduce(
    (sum, result) => sum + result.diagnostics.usage.totalTokens,
    0,
  );
  const totalCostUsd = results.reduce(
    (sum, result) => sum + result.diagnostics.usage.estimatedCostUsd,
    0,
  );
  const totalLatencyMs = results.reduce(
    (sum, result) => sum + result.diagnostics.durationMs,
    0,
  );

  return {
    cases: results.length,
    modelCalls,
    fallbackCount: results.filter((result) => result.usedFallback).length,
    skippedCount: results.filter((result) => result.diagnostics.skipped).length,
    totalPromptTokens,
    totalCompletionTokens,
    totalTokens,
    totalCostUsd,
    averageLatencyMs: results.length === 0 ? 0 : totalLatencyMs / results.length,
    averageCostPerRewrittenQueryUsd:
      modelCalls === 0 ? 0 : totalCostUsd / modelCalls,
    averageTokensPerRewrittenQuery: modelCalls === 0 ? 0 : totalTokens / modelCalls,
  };
}

export type EvalMetricKey =
  | "recallAt5"
  | "recallAt10"
  | "precisionAt5"
  | "mrr"
  | "ndcgAt5";

export function metricDelta(
  baseline: EvalMetrics,
  candidate: EvalMetrics,
): Record<EvalMetricKey, number> {
  return {
    recallAt5: candidate.recallAt5 - baseline.recallAt5,
    recallAt10: candidate.recallAt10 - baseline.recallAt10,
    precisionAt5: candidate.precisionAt5 - baseline.precisionAt5,
    mrr: candidate.mrr - baseline.mrr,
    ndcgAt5: candidate.ndcgAt5 - baseline.ndcgAt5,
  };
}

export function formatMetrics(metrics: EvalMetrics): Record<string, string> {
  return {
    "Recall@5": metrics.recallAt5.toFixed(3),
    "Recall@10": metrics.recallAt10.toFixed(3),
    "Precision@5": metrics.precisionAt5.toFixed(3),
    MRR: metrics.mrr.toFixed(3),
    "nDCG@5": metrics.ndcgAt5.toFixed(3),
  };
}
