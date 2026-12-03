import "dotenv/config";
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkHealth } from "@/lib/observability/health";
import {
  clearCostEvents,
  getCostSummary,
  recordDocumentProcessed,
  recordEmbeddingUsage,
  recordGenerationUsage,
  recordQuery,
  recordRetry,
  resolveCostRates,
} from "@/lib/cost/tracking";

test("health reports dependencies without exposing secrets", async () => {
  const healthy = await checkHealth({
    database: async () => undefined,
    vectorStore: async () => undefined,
    storage: () => true,
    generation: () => true,
    jobs: () => true,
  });
  assert.equal(healthy.status, "ok");
  assert.deepEqual(healthy.checks, {
    database: "ok",
    vectorStore: "ok",
    storage: "ok",
    generation: "ok",
    jobs: "ok",
  });
  assert.match(healthy.correlationId, /^health_/);

  const degraded = await checkHealth({
    database: async () => undefined,
    vectorStore: async () => {
      throw new Error("qdrant down");
    },
    storage: () => false,
    generation: () => true,
    jobs: () => true,
  });
  assert.equal(degraded.status, "degraded");
  assert.equal(degraded.checks.vectorStore, "unavailable");
  assert.equal(JSON.stringify(degraded).includes("qdrant down"), false);
});

test("cost rates are configurable", () => {
  const rates = resolveCostRates({
    NEXO_COST_EMBEDDING_PER_MILLION: "0.25",
    NEXO_COST_INPUT_PER_MILLION: "1",
    NEXO_COST_OUTPUT_PER_MILLION: "2",
  });
  assert.equal(rates.embeddingPerMillionTokens, 0.25);
  assert.equal(rates.generationInputPerMillionTokens, 1);
  assert.equal(rates.generationOutputPerMillionTokens, 2);
});

test("cost summary tracks usage, cache hits and retries", () => {
  clearCostEvents();
  const env = {
    NEXO_COST_EMBEDDING_PER_MILLION: "1",
    NEXO_COST_INPUT_PER_MILLION: "1",
    NEXO_COST_OUTPUT_PER_MILLION: "1",
  };
  recordEmbeddingUsage(
    { promptTokens: 1000, completionTokens: 0, totalTokens: 1000 },
    2,
  );
  recordGenerationUsage({ promptTokens: 2000, completionTokens: 1000, totalTokens: 3000 });
  recordDocumentProcessed(12);
  recordQuery(true);
  recordQuery(false);
  recordRetry();

  const summary = getCostSummary(env);
  assert.equal(summary.embeddingRequests, 2);
  assert.equal(summary.generationRequests, 1);
  assert.equal(summary.documentsProcessed, 1);
  assert.equal(summary.chunksGenerated, 12);
  assert.equal(summary.queries, 2);
  assert.equal(summary.cacheHits, 1);
  assert.equal(summary.cacheHitRate, 0.5);
  assert.equal(summary.retries, 1);
  assert.equal(summary.estimatedCostUsd, 0.004);
  assert.ok(summary.estimatedCostPerDocumentUsd > 0);
  assert.ok(summary.estimatedCostPerQueryUsd > 0);
  clearCostEvents();
});
