import "dotenv/config";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { RetrievalError } from "@/lib/retrieval/errors";
import { hybridRetrieve } from "@/lib/retrieval/hybrid";
import type { RetrievedChunk, RetrievalSource } from "@/lib/retrieval/types";

const organizationId = "11111111-1111-4111-8111-111111111111";
const knowledgeBaseId = "22222222-2222-4222-8222-222222222222";
const documentId = "33333333-3333-4333-8333-333333333333";
const denseChunkId = "44444444-4444-4444-8444-444444444444";
const keywordChunkId = "55555555-5555-4555-8555-555555555555";

const originalInfo = console.info;
const originalWarn = console.warn;
before(() => {
  console.info = () => undefined;
  console.warn = () => undefined;
});
after(() => {
  console.info = originalInfo;
  console.warn = originalWarn;
});

function chunk(id: string, source: RetrievalSource, pageNumber = 2): RetrievedChunk {
  return {
    chunkId: id,
    documentId,
    documentName: "guide.md",
    content: `Content of ${id}`,
    knowledgeBaseId,
    organizationId,
    score: source === "dense" ? 0.9 : 0.05,
    retrievalSource: source,
    matchedSources: [source],
    originalRank: 1,
    originalScore: source === "dense" ? 0.9 : 0.05,
    metadata: { chunkIndex: 1, pageNumber },
  };
}

function result(chunks: RetrievedChunk[]) {
  return {
    results: chunks,
    diagnostics: {
      mode: "hybrid" as const,
      totalDurationMs: 1,
      dense: { attempted: true, succeeded: true, durationMs: 1, resultCount: chunks.length, filteredOutCount: 0 },
      keyword: { attempted: true, succeeded: true, durationMs: 1, resultCount: chunks.length, filteredOutCount: 0 },
      fusedCount: chunks.length,
      degraded: false,
      failures: [],
    },
  };
}

function makeDeps(overrides: Record<string, unknown> = {}) {
  const calls: Record<string, unknown> = {};
  const deps = {
    getAuthorizedKnowledgeBase: async () => ({
      id: knowledgeBaseId,
      organizationId,
      name: "Docs",
    }),
    verifyDocumentInKnowledgeBase: async () => true,
    verifyDocumentsInKnowledgeBase: async (ids: string[]) => ids,
    embedQuery: async () => ({ status: "SUCCESS", vector: [0.1] }),
    retrieveDense: async (input: unknown, options: unknown) => {
      calls.denseInput = input;
      calls.denseOptions = options;
      return result([chunk(denseChunkId, "dense", 4)]);
    },
    searchKeyword: async (input: unknown) => {
      calls.keywordInput = input;
      return result([chunk(keywordChunkId, "keyword", 8)]);
    },
    config: {
      mode: "hybrid" as const,
      denseTopK: 5,
      keywordTopK: 10,
      finalTopK: 5,
      rrfConstant: 60,
      language: "english" as const,
      denseEnabled: true,
      keywordEnabled: true,
      maxQueryLength: 1000,
    },
    embeddingConfig: {},
    ...overrides,
  };
  return { deps, calls };
}

const input = { userId: "user-1", query: "How do I rotate an API key?", knowledgeBaseId };

test("fuses results from both methods and preserves citation identifiers", async () => {
  const { deps } = makeDeps();
  const response = await hybridRetrieve(input, deps as never);
  assert.equal(response.results.length, 2);
  assert.deepEqual(
    response.results.map((item) => item.chunkId).sort(),
    [denseChunkId, keywordChunkId].sort(),
  );
  for (const item of response.results) {
    assert.equal(item.documentId, documentId);
    assert.equal(item.knowledgeBaseId, knowledgeBaseId);
    assert.equal(item.organizationId, organizationId);
    assert.ok(item.documentName);
    assert.ok(item.metadata.pageNumber);
  }
  assert.ok(Math.abs(response.results[0]!.score - 1 / 61) < 1e-12);
  assert.equal(response.diagnostics.fusedCount, 2);
  assert.equal(response.diagnostics.degraded, false);
});

test("returns dense results when keyword search fails", async () => {
  const { deps } = makeDeps({
    searchKeyword: async () => { throw new Error("neon down"); },
  });
  const response = await hybridRetrieve(input, deps as never);
  assert.deepEqual(response.results.map((item) => item.chunkId), [denseChunkId]);
  assert.equal(response.diagnostics.degraded, true);
  assert.deepEqual(response.diagnostics.failures, [{ method: "keyword", code: "INTERNAL_ERROR" }]);
  assert.equal(response.results[0]!.retrievalSource, "dense");
});

test("returns keyword results when dense search fails", async () => {
  const { deps } = makeDeps({
    retrieveDense: async () => { throw new Error("qdrant down"); },
  });
  const response = await hybridRetrieve(input, deps as never);
  assert.deepEqual(response.results.map((item) => item.chunkId), [keywordChunkId]);
  assert.equal(response.diagnostics.degraded, true);
  assert.equal(response.diagnostics.failures[0]?.method, "dense");
  assert.equal(response.results[0]!.retrievalSource, "keyword");
});

test("returns a structured retrieval error when both methods fail", async () => {
  const { deps } = makeDeps({
    retrieveDense: async () => { throw new Error("qdrant down"); },
    searchKeyword: async () => { throw new Error("neon down"); },
  });
  await assert.rejects(
    () => hybridRetrieve(input, deps as never),
    (error: unknown) => error instanceof RetrievalError && error.code === "SEARCH_FAILED" && error.retryable,
  );
});

test("uses the surviving method when one result set is empty", async () => {
  const { deps } = makeDeps({
    retrieveDense: async () => result([]),
  });
  const response = await hybridRetrieve(input, deps as never);
  assert.deepEqual(response.results.map((item) => item.chunkId), [keywordChunkId]);
  assert.equal(response.diagnostics.dense.resultCount, 0);
  assert.equal(response.diagnostics.keyword.resultCount, 1);
});

test("passes per-method topK, language and tenant filters to the retrieval systems", async () => {
  const { deps, calls } = makeDeps({
    config: {
      mode: "hybrid",
      denseTopK: 3,
      keywordTopK: 12,
      finalTopK: 2,
      rrfConstant: 60,
      language: "simple",
      denseEnabled: true,
      keywordEnabled: true,
      maxQueryLength: 1000,
    },
  });
  const response = await hybridRetrieve(
    { ...input, filters: { documentId } },
    deps as never,
  );
  assert.equal(response.results.length, 2);
  assert.equal((calls.denseOptions as { retrievalConfig: { topK: number } }).retrievalConfig.topK, 3);
  assert.equal((calls.keywordInput as { limit: number }).limit, 12);
  assert.equal((calls.keywordInput as { language: string }).language, "simple");
  assert.equal((calls.keywordInput as { organizationId: string }).organizationId, organizationId);
  assert.equal((calls.keywordInput as { documentId?: string }).documentId, documentId);
});

test("respects the final result limit", async () => {
  const { deps } = makeDeps({
    config: {
      mode: "hybrid",
      denseTopK: 5,
      keywordTopK: 10,
      finalTopK: 1,
      rrfConstant: 60,
      language: "english",
      denseEnabled: true,
      keywordEnabled: true,
      maxQueryLength: 1000,
    },
  });
  const response = await hybridRetrieve(input, deps as never);
  assert.equal(response.results.length, 1);
});

test("skips keyword retrieval in dense-only mode", async () => {
  let keywordCalls = 0;
  const { deps } = makeDeps({
    searchKeyword: async () => {
      keywordCalls += 1;
      return result([]);
    },
  });
  const response = await hybridRetrieve(
    { ...input, mode: "dense" },
    deps as never,
  );
  assert.equal(keywordCalls, 0);
  assert.equal(response.diagnostics.mode, "dense");
  assert.deepEqual(response.results.map((item) => item.chunkId), [denseChunkId]);
  assert.equal(response.results[0]!.score, 0.9);
});

test("validates authorization and query inputs before retrieving", async () => {
  const { deps } = makeDeps({ getAuthorizedKnowledgeBase: async () => null });
  await assert.rejects(
    () => hybridRetrieve(input, deps as never),
    (error: unknown) => error instanceof RetrievalError && error.code === "UNAUTHORIZED",
  );

  const { deps: authorizedDeps } = makeDeps();
  await assert.rejects(
    () => hybridRetrieve({ ...input, query: "   " }, authorizedDeps as never),
    (error: unknown) => error instanceof RetrievalError && error.code === "INVALID_QUERY",
  );
});
