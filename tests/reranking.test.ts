import "dotenv/config";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { RerankError } from "@/lib/reranking/errors";
import { rerankChunks } from "@/lib/reranking/service";
import type {
  RerankDeps,
  RerankProvider,
  RerankProviderRequest,
  RerankProviderResponse,
} from "@/lib/reranking/types";
import type { RetrievedChunk } from "@/lib/retrieval/types";

const organizationId = "11111111-1111-4111-8111-111111111111";
const knowledgeBaseId = "22222222-2222-4222-8222-222222222222";
const documentId = "33333333-3333-4333-8333-333333333333";

const originalInfo = console.info;
before(() => {
  console.info = () => undefined;
});
after(() => {
  console.info = originalInfo;
});

function chunk(
  id: string,
  content = `Content of ${id}`,
  score = 0.9,
  rank = 1,
): RetrievedChunk {
  return {
    chunkId: id,
    documentId,
    documentName: `${id}.md`,
    content,
    knowledgeBaseId,
    organizationId,
    score,
    retrievalSource: "dense",
    matchedSources: ["dense", "keyword"],
    originalRank: rank,
    originalScore: score,
    metadata: {
      chunkIndex: rank,
      pageNumber: 3,
      sectionHeading: "Section A",
    },
  };
}

function provider(
  results: RerankProviderResponse["results"],
  usage?: RerankProviderResponse["usage"],
): RerankProvider {
  return {
    name: "cohere",
    async rerank() {
      return {
        results,
        ...(usage ? { usage } : {}),
      };
    },
  };
}

function deps(rerankProvider: RerankProvider): Partial<RerankDeps> {
  return {
    provider: rerankProvider,
    sleep: async () => undefined,
  };
}

test("returns the original order without calling the provider when reranking is disabled", async () => {
  let calls = 0;
  const rerankProvider: RerankProvider = {
    name: "cohere",
    async rerank() {
      calls += 1;
      return { results: [] };
    },
  };

  const result = await rerankChunks(
    {
      query: "deletion",
      chunks: [chunk("a", "A", 0.9), chunk("b", "B", 0.8), chunk("c", "C", 0.7)],
      topN: 2,
      config: { enabled: false },
    },
    deps(rerankProvider),
  );

  assert.deepEqual(result.results.map((item) => item.chunkId), ["a", "b"]);
  assert.equal(calls, 0);
  assert.equal(result.diagnostics.enabled, false);
  assert.equal(result.diagnostics.attempted, false);
  assert.equal(result.diagnostics.provider, "disabled");
});

test("reorders chunks by relevance and preserves citation metadata", async () => {
  const rerankProvider = provider([
    { index: 2, relevanceScore: 0.99 },
    { index: 0, relevanceScore: 0.5 },
    { index: 1, relevanceScore: 0.1 },
  ]);

  const result = await rerankChunks(
    {
      query: "document deletion",
      chunks: [
        chunk("a", "A", 0.9, 1),
        chunk("b", "B", 0.8, 2),
        chunk("c", "C", 0.7, 3),
      ],
      topN: 3,
      knowledgeBaseId,
      organizationId,
      config: { enabled: true, maxCandidates: 20, topN: 3 },
    },
    deps(rerankProvider),
  );

  assert.deepEqual(result.results.map((item) => item.chunkId), ["c", "a", "b"]);
  const top = result.results[0]!;
  assert.equal(top.score, 0.99);
  assert.equal(top.originalScore, 0.7);
  assert.equal(top.originalRank, 3);
  assert.equal(top.rerank?.previousScore, 0.7);
  assert.equal(top.rerank?.previousRank, 3);
  assert.equal(top.rerank?.provider, "cohere");
  assert.equal(top.documentId, documentId);
  assert.equal(top.metadata.pageNumber, 3);
  assert.equal(top.metadata.sectionHeading, "Section A");
  assert.deepEqual(top.matchedSources, ["dense", "keyword"]);
  assert.equal(result.diagnostics.rerankedCount, 3);
  assert.equal(result.diagnostics.fallbackUsed, false);
});

test("deduplicates, caps and truncates candidates before sending them to the provider", async () => {
  const chunks = Array.from({ length: 22 }, (_, index) =>
    chunk(`c${index}`, "x".repeat(50), 1 - index / 100, index + 1),
  );
  chunks.splice(5, 0, chunks[0]!);
  let request: RerankProviderRequest | undefined;
  const rerankProvider: RerankProvider = {
    name: "cohere",
    async rerank(input) {
      request = input;
      return {
        results: input.documents.map((_, index) => ({
          index,
          relevanceScore: 1 - index / 1000,
        })),
      };
    },
  };

  const result = await rerankChunks(
    {
      query: "a very long query",
      chunks,
      topN: 5,
      config: {
        enabled: true,
        maxCandidates: 20,
        topN: 5,
        maxQueryCharacters: 5,
        maxDocumentCharacters: 10,
      },
    },
    deps(rerankProvider),
  );

  assert.equal(request?.query.length, 5);
  assert.equal(request?.query, "a ver");
  assert.equal(request?.documents.length, 20);
  assert.ok(request?.documents.every((document) => document.length === 10));
  assert.equal(result.diagnostics.candidateCount, 23);
  assert.equal(result.diagnostics.deduplicatedCount, 22);
  assert.equal(result.diagnostics.cappedCount, 20);
  assert.equal(result.diagnostics.sentCount, 20);
  assert.equal(result.results.length, 5);
  assert.deepEqual(
    result.results.map((item) => item.chunkId),
    ["c0", "c1", "c2", "c3", "c4"],
  );
});

test("rejects unknown provider indices and falls back to the original ranking", async () => {
  const rerankProvider = provider([{ index: 99, relevanceScore: 0.99 }]);

  const result = await rerankChunks(
    {
      query: "deletion",
      chunks: [chunk("a", "A", 0.9), chunk("b", "B", 0.8)],
      topN: 2,
      config: { enabled: true, maxCandidates: 20, topN: 2 },
    },
    deps(rerankProvider),
  );

  assert.deepEqual(result.results.map((item) => item.chunkId), ["a", "b"]);
  assert.equal(result.diagnostics.fallbackUsed, true);
  assert.equal(result.diagnostics.degraded, true);
  assert.equal(result.diagnostics.failureCode, "INVALID_RESPONSE");
  assert.equal(result.diagnostics.rerankedCount, 0);
});

test("rejects duplicate provider indices and invalid scores", async () => {
  const duplicate = provider([
    { index: 1, relevanceScore: 0.9 },
    { index: 1, relevanceScore: 0.8 },
  ]);
  const invalidScore = provider([{ index: 0, relevanceScore: 2 }]);

  const duplicateResult = await rerankChunks(
    {
      query: "deletion",
      chunks: [chunk("a", "A", 0.9), chunk("b", "B", 0.8)],
      topN: 2,
      config: { enabled: true, maxCandidates: 20, topN: 2 },
    },
    deps(duplicate),
  );
  const invalidScoreResult = await rerankChunks(
    {
      query: "deletion",
      chunks: [chunk("a", "A", 0.9), chunk("b", "B", 0.8)],
      topN: 2,
      config: { enabled: true, maxCandidates: 20, topN: 2 },
    },
    deps(invalidScore),
  );

  assert.equal(duplicateResult.diagnostics.failureCode, "INVALID_RESPONSE");
  assert.equal(invalidScoreResult.diagnostics.failureCode, "INVALID_RESPONSE");
  assert.deepEqual(duplicateResult.results.map((item) => item.chunkId), ["a", "b"]);
  assert.deepEqual(invalidScoreResult.results.map((item) => item.chunkId), ["a", "b"]);
});

test("keeps valid partial results and appends unscored candidates in original order", async () => {
  const rerankProvider = provider([{ index: 1, relevanceScore: 0.95 }]);

  const result = await rerankChunks(
    {
      query: "deletion",
      chunks: [chunk("a", "A", 0.9), chunk("b", "B", 0.8), chunk("c", "C", 0.7)],
      topN: 3,
      config: { enabled: true, maxCandidates: 20, topN: 3 },
    },
    deps(rerankProvider),
  );

  assert.deepEqual(result.results.map((item) => item.chunkId), ["b", "a", "c"]);
  assert.equal(result.results[0]?.rerank?.score, 0.95);
  assert.equal(result.results[1]?.rerank, undefined);
  assert.equal(result.diagnostics.partial, true);
  assert.equal(result.diagnostics.rerankedCount, 1);
  assert.equal(result.diagnostics.unscoredCount, 2);
  assert.equal(result.diagnostics.degraded, true);
});

test("retries retryable provider failures within the configured bound", async () => {
  let calls = 0;
  const sleeps: number[] = [];
  const rerankProvider: RerankProvider = {
    name: "cohere",
    async rerank(request) {
      calls += 1;
      if (calls === 1) {
        throw new RerankError("RATE_LIMITED", "rate limited", true);
      }
      return {
        results: request.documents.map((_, index) => ({
          index,
          relevanceScore: 1 - index / 10,
        })),
      };
    },
  };

  const result = await rerankChunks(
    {
      query: "deletion",
      chunks: [chunk("a", "A", 0.9), chunk("b", "B", 0.8)],
      topN: 2,
      config: {
        enabled: true,
        maxCandidates: 20,
        topN: 2,
        maxRetries: 1,
        retryDelayMs: 10,
      },
    },
    {
      provider: rerankProvider,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    },
  );

  assert.equal(calls, 2);
  assert.deepEqual(sleeps, [10]);
  assert.equal(result.diagnostics.retryCount, 1);
  assert.equal(result.diagnostics.fallbackUsed, false);
  assert.equal(result.diagnostics.attempted, true);
});

test("does not retry authentication failures", async () => {
  let calls = 0;
  const rerankProvider: RerankProvider = {
    name: "cohere",
    async rerank() {
      calls += 1;
      throw new RerankError("AUTH_FAILED", "bad key", false);
    },
  };

  const result = await rerankChunks(
    {
      query: "deletion",
      chunks: [chunk("a", "A", 0.9), chunk("b", "B", 0.8)],
      topN: 2,
      config: {
        enabled: true,
        maxCandidates: 20,
        topN: 2,
        maxRetries: 3,
      },
    },
    deps(rerankProvider),
  );

  assert.equal(calls, 1);
  assert.equal(result.diagnostics.failureCode, "AUTH_FAILED");
  assert.equal(result.diagnostics.fallbackUsed, true);
  assert.deepEqual(result.results.map((item) => item.chunkId), ["a", "b"]);
});

test("falls back when the provider times out or is unavailable", async () => {
  const timeoutProvider: RerankProvider = {
    name: "cohere",
    async rerank() {
      throw new RerankError("TIMEOUT", "timed out", true);
    },
  };
  const outageProvider: RerankProvider = {
    name: "cohere",
    async rerank() {
      throw new RerankError("PROVIDER_UNAVAILABLE", "unavailable", true);
    },
  };

  const timeoutResult = await rerankChunks(
    {
      query: "deletion",
      chunks: [chunk("a", "A", 0.9), chunk("b", "B", 0.8)],
      topN: 2,
      config: { enabled: true, maxCandidates: 20, topN: 2, maxRetries: 0 },
    },
    deps(timeoutProvider),
  );
  const outageResult = await rerankChunks(
    {
      query: "deletion",
      chunks: [chunk("a", "A", 0.9), chunk("b", "B", 0.8)],
      topN: 2,
      config: { enabled: true, maxCandidates: 20, topN: 2, maxRetries: 0 },
    },
    deps(outageProvider),
  );

  assert.equal(timeoutResult.diagnostics.failureCode, "TIMEOUT");
  assert.equal(outageResult.diagnostics.failureCode, "PROVIDER_UNAVAILABLE");
  assert.deepEqual(timeoutResult.results.map((item) => item.chunkId), ["a", "b"]);
  assert.deepEqual(outageResult.results.map((item) => item.chunkId), ["a", "b"]);
});

test("returns empty results without calling the provider for empty candidates", async () => {
  let calls = 0;
  const rerankProvider: RerankProvider = {
    name: "cohere",
    async rerank() {
      calls += 1;
      return { results: [] };
    },
  };

  const result = await rerankChunks(
    {
      query: "deletion",
      chunks: [],
      topN: 5,
      config: { enabled: true, maxCandidates: 20, topN: 5 },
    },
    deps(rerankProvider),
  );

  assert.deepEqual(result.results, []);
  assert.equal(calls, 0);
  assert.equal(result.diagnostics.candidateCount, 0);
  assert.equal(result.diagnostics.resultCount, 0);
  assert.equal(result.diagnostics.attempted, false);
});

test("falls back when provider configuration is missing", async () => {
  const result = await rerankChunks(
    {
      query: "deletion",
      chunks: [chunk("a", "A", 0.9), chunk("b", "B", 0.8)],
      topN: 2,
      config: { enabled: true, maxCandidates: 20, topN: 2 },
    },
    {
      createProvider: () => {
        throw new RerankError("CONFIGURATION_ERROR", "missing key", false);
      },
      sleep: async () => undefined,
    },
  );

  assert.equal(result.diagnostics.failureCode, "CONFIGURATION_ERROR");
  assert.equal(result.diagnostics.fallbackUsed, true);
  assert.deepEqual(result.results.map((item) => item.chunkId), ["a", "b"]);
});

test("estimates cost from provider usage without logging document content", async () => {
  const rerankProvider = provider(
    [{ index: 0, relevanceScore: 0.9 }],
    { searchUnits: 2, inputTokens: 1_000_000 },
  );

  const result = await rerankChunks(
    {
      query: "deletion",
      chunks: [chunk("a", "A", 0.9)],
      topN: 1,
      config: {
        enabled: true,
        maxCandidates: 20,
        topN: 1,
        searchCostPerThousandUnits: 2,
        inputCostPerMillionTokens: 0.5,
      },
    },
    deps(rerankProvider),
  );

  assert.equal(result.diagnostics.estimatedCostUsd, 0.504);
  assert.deepEqual(result.diagnostics.usage, {
    searchUnits: 2,
    inputTokens: 1_000_000,
  });
});
