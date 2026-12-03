import assert from "node:assert/strict";
import { test } from "node:test";
import { summarizeRerankRuns } from "@/lib/reranking/eval";

test("summarizes quality, latency and cost for reranking evaluation runs", () => {
  const summary = summarizeRerankRuns([
    {
      query: "q1",
      retrievedChunkIds: ["a", "b"],
      relevantChunkIds: ["a"],
      latencyMs: 10,
      costUsd: 0.002,
    },
    {
      query: "q2",
      retrievedChunkIds: ["c"],
      relevantChunkIds: ["z"],
      latencyMs: 30,
      costUsd: 0.004,
    },
  ]);

  assert.equal(summary.metrics.recallAt5, 0.5);
  assert.equal(summary.metrics.recallAt10, 0.5);
  assert.equal(summary.metrics.precisionAt5, 0.1);
  assert.equal(summary.metrics.mrr, 0.5);
  assert.equal(summary.metrics.ndcgAt5, 0.5);
  assert.equal(summary.averageLatencyMs, 20);
  assert.equal(summary.averageCostUsd, 0.003);
  assert.equal(summary.totalCostUsd, 0.006);
});

test("handles an empty reranking evaluation set", () => {
  const summary = summarizeRerankRuns([]);
  assert.deepEqual(summary.metrics, {
    recallAt5: 0,
    recallAt10: 0,
    precisionAt5: 0,
    mrr: 0,
    ndcgAt5: 0,
  });
  assert.equal(summary.averageLatencyMs, 0);
  assert.equal(summary.averageCostUsd, 0);
  assert.equal(summary.totalCostUsd, 0);
});
