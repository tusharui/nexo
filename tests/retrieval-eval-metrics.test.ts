import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateRuns } from "@/lib/retrieval/eval/metrics";

test("computes recall, precision, MRR and nDCG from ranked results", () => {
  const metrics = evaluateRuns([
    {
      query: "q1",
      retrievedChunkIds: ["a", "b", "c", "d", "e"],
      relevantChunkIds: ["b", "d"],
    },
  ]);
  assert.equal(metrics.recallAt5, 1);
  assert.equal(metrics.recallAt10, 1);
  assert.equal(metrics.precisionAt5, 0.4);
  assert.equal(metrics.mrr, 0.5);
  assert.ok(metrics.ndcgAt5 > 0 && metrics.ndcgAt5 < 1);
});

test("handles misses and empty runs without divide-by-zero", () => {
  const metrics = evaluateRuns([
    { query: "q1", retrievedChunkIds: ["a"], relevantChunkIds: ["z"] },
    { query: "q2", retrievedChunkIds: [], relevantChunkIds: [] },
    {
      query: "q3",
      retrievedChunkIds: Array.from({ length: 10 }, (_, index) => `chunk-${index}`),
      relevantChunkIds: ["chunk-2", "chunk-9"],
    },
  ]);
  assert.equal(metrics.mrr, 1 / 3 / 3);
  assert.ok(metrics.recallAt5 > 0);
  assert.ok(Number.isFinite(metrics.ndcgAt5));
  assert.deepEqual(evaluateRuns([]), {
    recallAt5: 0,
    recallAt10: 0,
    precisionAt5: 0,
    mrr: 0,
    ndcgAt5: 0,
  });
});
