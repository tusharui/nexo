import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyQuery } from "@/lib/query-rewriting/classifier";
import { queryRewriteEvaluationDataset } from "@/lib/query-rewriting/eval/dataset";
import {
  formatMetrics,
  metricDelta,
  summarizeQueryRewriteUsage,
} from "@/lib/query-rewriting/eval/metrics";
import { directQueryRewrite } from "@/lib/query-rewriting/service";
import type { QueryRewriteResult } from "@/lib/query-rewriting/types";

function usageResult(
  latencyMs: number,
  promptTokens: number,
  completionTokens: number,
  cost: number,
  skipped: boolean,
  usedFallback: boolean,
): QueryRewriteResult {
  const base = directQueryRewrite("question");
  return {
    ...base,
    usedFallback,
    diagnostics: {
      durationMs: latencyMs,
      model: "gemini-4-hydrogen",
      skipped,
      usedFallback,
      usage: {
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens,
        estimatedCostUsd: cost,
        estimated: true,
      },
    },
  };
}

test("evaluation dataset classifications match their expected query types", () => {
  for (const item of queryRewriteEvaluationDataset) {
    assert.equal(
      classifyQuery(item.query, item.history).queryType,
      item.expectedQueryType,
      item.id,
    );
  }
});

test("summarizes rewriting latency, tokens and cost per rewritten query", () => {
  const summary = summarizeQueryRewriteUsage([
    usageResult(100, 100, 20, 0.0001, false, false),
    usageResult(300, 200, 40, 0.0003, false, false),
    usageResult(10, 0, 0, 0, true, false),
    usageResult(20, 0, 0, 0, false, true),
  ]);

  assert.equal(summary.cases, 4);
  assert.equal(summary.modelCalls, 3);
  assert.equal(summary.fallbackCount, 1);
  assert.equal(summary.skippedCount, 1);
  assert.equal(summary.totalPromptTokens, 300);
  assert.equal(summary.totalCompletionTokens, 60);
  assert.equal(summary.totalTokens, 360);
  assert.ok(Math.abs(summary.totalCostUsd - 0.0004) < 1e-12);
  assert.equal(summary.averageLatencyMs, 107.5);
  assert.ok(Math.abs(summary.averageCostPerRewrittenQueryUsd - 0.0004 / 3) < 1e-12);
  assert.equal(summary.averageTokensPerRewrittenQuery, 120);
});

test("formats metric deltas for baseline comparisons", () => {
  const baseline = {
    recallAt5: 0.4,
    recallAt10: 0.5,
    precisionAt5: 0.2,
    mrr: 0.3,
    ndcgAt5: 0.35,
  };
  const candidate = {
    recallAt5: 0.6,
    recallAt10: 0.7,
    precisionAt5: 0.3,
    mrr: 0.45,
    ndcgAt5: 0.4,
  };

  const delta = metricDelta(baseline, candidate);
  assert.ok(Math.abs(delta.recallAt5 - 0.2) < 1e-12);
  assert.ok(Math.abs(delta.recallAt10 - 0.2) < 1e-12);
  assert.ok(Math.abs(delta.precisionAt5 - 0.1) < 1e-12);
  assert.ok(Math.abs(delta.mrr - 0.15) < 1e-12);
  assert.ok(Math.abs(delta.ndcgAt5 - 0.05) < 1e-12);
  assert.deepEqual(formatMetrics(candidate), {
    "Recall@5": "0.600",
    "Recall@10": "0.700",
    "Precision@5": "0.300",
    MRR: "0.450",
    "nDCG@5": "0.400",
  });
});
