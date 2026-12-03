import "dotenv/config";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  buildQueryCacheKey,
  clearQueryCache,
  getCachedResult,
  getQueryCacheStats,
  invalidateDocument,
  invalidateKnowledgeBase,
  invalidateUser,
  setCachedResult,
} from "@/lib/query/cache";
import type { GenerationResult } from "@/lib/generation/types";

const original = {
  enabled: process.env.NEXO_QUERY_CACHE_ENABLED,
  ttl: process.env.NEXO_QUERY_CACHE_TTL_MS,
};

afterEach(() => {
  clearQueryCache();
  if (original.enabled === undefined) delete process.env.NEXO_QUERY_CACHE_ENABLED;
  else process.env.NEXO_QUERY_CACHE_ENABLED = original.enabled;
  if (original.ttl === undefined) delete process.env.NEXO_QUERY_CACHE_TTL_MS;
  else process.env.NEXO_QUERY_CACHE_TTL_MS = original.ttl;
});

const input = {
  userId: "user_1",
  organizationId: "11111111-1111-4111-8111-111111111111",
  knowledgeBaseId: "22222222-2222-4222-8222-222222222222",
  query: "  What   is Hybrid  Search? ",
  model: "gemini-4-hydrogen",
  promptVersion: "v1",
};

const result: GenerationResult = {
  answer: "Hybrid search combines dense and keyword retrieval.",
  citations: [
    {
      sourceId: "SOURCE_1",
      chunkId: "33333333-3333-4333-8333-333333333333",
      documentId: "44444444-4444-4444-8444-444444444444",
      documentName: "search.pdf",
    },
  ],
  insufficientContext: false,
};

test("cache keys are normalized and isolated per user", () => {
  const first = buildQueryCacheKey(input);
  assert.equal(first, buildQueryCacheKey({ ...input, query: "what is hybrid search?" }));
  assert.notEqual(first, buildQueryCacheKey({ ...input, userId: "user_2" }));
  assert.notEqual(
    first,
    buildQueryCacheKey({ ...input, knowledgeBaseId: "55555555-5555-4555-8555-555555555555" }),
  );
});

test("stores and retrieves results with hit statistics", () => {
  const key = buildQueryCacheKey(input);
  assert.equal(getCachedResult(key, input.userId), undefined);
  setCachedResult(key, result, input);
  assert.equal(getCachedResult(key, input.userId)?.answer, result.answer);
  assert.equal(getCachedResult(key, "user_2"), undefined);
  const stats = getQueryCacheStats();
  assert.ok(stats.hits >= 1);
  assert.ok(stats.misses >= 1);
});

test("expires entries after the configured TTL", async () => {
  process.env.NEXO_QUERY_CACHE_TTL_MS = "1000";
  const key = buildQueryCacheKey({ ...input, query: "expires soon" });
  setCachedResult(key, result, { ...input, query: "expires soon" });
  assert.ok(getCachedResult(key, input.userId));
  await new Promise((resolve) => setTimeout(resolve, 1100));
  assert.equal(getCachedResult(key, input.userId), undefined);
});

test("disabled cache does not store or return results", () => {
  process.env.NEXO_QUERY_CACHE_ENABLED = "false";
  const key = buildQueryCacheKey(input);
  setCachedResult(key, result, input);
  assert.equal(getCachedResult(key, input.userId), undefined);
});

test("invalidates by knowledge base, document and user", () => {
  const key = buildQueryCacheKey(input);
  setCachedResult(key, result, input);
  assert.equal(invalidateKnowledgeBase(input.knowledgeBaseId), 1);
  assert.equal(getCachedResult(key, input.userId), undefined);

  setCachedResult(key, result, input);
  assert.equal(invalidateDocument(result.citations[0]!.documentId), 1);
  assert.equal(getCachedResult(key, input.userId), undefined);

  setCachedResult(key, result, input);
  assert.equal(invalidateUser(input.userId), 1);
  assert.equal(getCachedResult(key, input.userId), undefined);
});

test("insufficient answers are never cached", () => {
  const key = buildQueryCacheKey({ ...input, query: "uncached" });
  setCachedResult(key, { ...result, insufficientContext: true }, { ...input, query: "uncached" });
  assert.equal(getCachedResult(key, input.userId), undefined);
});
