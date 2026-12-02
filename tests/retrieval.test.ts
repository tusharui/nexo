import "dotenv/config";
import assert from "node:assert/strict";
import { test } from "node:test";

import { RetrievalError } from "@/lib/retrieval/errors";
import { retrieveRelevantChunks } from "@/lib/retrieval/service";


const organizationId = "11111111-1111-4111-8111-111111111111";
const knowledgeBaseId = "22222222-2222-4222-8222-222222222222";
const documentId = "33333333-3333-4333-8333-333333333333";
const chunkOneId = "44444444-4444-4444-8444-444444444444";
const chunkTwoId = "55555555-5555-4555-8555-555555555555";

function makeDeps(overrides: Record<string, unknown> = {}) {
  const searchCalls: Array<Record<string, unknown>> = [];
  const deps = {
    getAuthorizedKnowledgeBase: async () => ({
      id: knowledgeBaseId,
      organizationId,
      name: "Docs",
    }),
    verifyDocumentInKnowledgeBase: async () => true,
    embedQuery: async () => ({
      status: "SUCCESS",
      vector: Array.from({ length: 768 }, (_, index) => (index + 1) / 1000),
    }),
    search: async (params: Record<string, unknown>) => {
      searchCalls.push(params);
      return {
        points: [
          {
            id: "point-1",
            score: 0.91,
            payload: {
              organizationId,
              knowledgeBaseId,
              documentId,
              chunkId: chunkOneId,
              chunkIndex: 0,
              pageNumber: 2,
              sectionHeading: "Setup",
              startChar: 0,
              endChar: 40,
              characterCount: 40,
            },
          },
          {
            id: "point-2",
            score: 0.82,
            payload: {
              organizationId,
              knowledgeBaseId,
              documentId,
              chunkId: chunkTwoId,
              chunkIndex: 1,
            },
          },
        ],
      };
    },
    fetchChunks: async () => [
      {
        id: chunkTwoId,
        chunkIndex: 1,
        content: "Second chunk content.",
        pageNumber: null,
        metadata: {},
        document: { id: documentId, name: "guide.md" },
      },
      {
        id: chunkOneId,
        chunkIndex: 0,
        content: "First chunk content.",
        pageNumber: 2,
        metadata: { sectionHeading: "Setup", startChar: 0, endChar: 40, characterCount: 40 },
        document: { id: documentId, name: "guide.md" },
      },
    ],
    retrievalConfig: {},
    embeddingConfig: {},
    ...overrides,
  };
  return { deps, searchCalls };
}

function expectCode(code: string) {
  return (error: unknown): boolean =>
    error instanceof RetrievalError && error.code === code;
}

test("returns canonical chunks in Qdrant ranking order", async () => {
  const { deps } = makeDeps();
  const result = await retrieveRelevantChunks(
    { userId: "user-1", query: "How do I rotate a key?", knowledgeBaseId },
    deps as never,
  );

  assert.equal(result.results.length, 2);
  assert.equal(result.results[0]?.chunkId, chunkOneId);
  assert.equal(result.results[1]?.chunkId, chunkTwoId);
  assert.equal(result.results[0]?.content, "First chunk content.");
  assert.equal(result.results[0]?.documentName, "guide.md");
  assert.equal(result.results[0]?.metadata.pageNumber, 2);
  assert.equal(result.results[0]?.metadata.sectionHeading, "Setup");
  assert.ok(result.results[0]!.score > result.results[1]!.score);
});

test("builds mandatory tenant filters and passes topK", async () => {
  const { deps, searchCalls } = makeDeps({
    retrievalConfig: { topK: 3, maxTopK: 20, maxQueryLength: 1000 },
  });
  await retrieveRelevantChunks(
    { userId: "user-1", query: "rotate key", knowledgeBaseId, filters: { documentId } },
    deps as never,
  );

  assert.equal(searchCalls.length, 1);
  const call = searchCalls[0]!;
  assert.equal(call.limit, 3);
  assert.deepEqual(call.filter, {
    must: [
      { key: "organizationId", match: { value: organizationId } },
      { key: "knowledgeBaseId", match: { value: knowledgeBaseId } },
      { key: "documentId", match: { value: documentId } },
    ],
  });
});

test("ignores Qdrant hits with mismatched tenant payload", async () => {
  const { deps } = makeDeps({
    search: async () => ({
      points: [
        {
          id: "point-bad",
          score: 0.99,
          payload: {
            organizationId: "other-org",
            knowledgeBaseId,
            documentId,
            chunkId: chunkOneId,
            chunkIndex: 0,
          },
        },
      ],
    }),
  });

  const result = await retrieveRelevantChunks(
    { userId: "user-1", query: "rotate key", knowledgeBaseId },
    deps as never,
  );
  assert.equal(result.results.length, 0);
});

test("skips stale Qdrant references missing from Neon", async () => {
  const { deps } = makeDeps({
    fetchChunks: async () => [
      {
        id: chunkTwoId,
        chunkIndex: 1,
        content: "Second chunk content.",
        pageNumber: null,
        metadata: {},
        document: { id: documentId, name: "guide.md" },
      },
    ],
  });

  const result = await retrieveRelevantChunks(
    { userId: "user-1", query: "rotate key", knowledgeBaseId },
    deps as never,
  );
  assert.equal(result.results.length, 1);
  assert.equal(result.results[0]?.chunkId, chunkTwoId);
});

test("rejects empty queries", async () => {
  const { deps } = makeDeps();
  await assert.rejects(
    () => retrieveRelevantChunks({ userId: "user-1", query: "   ", knowledgeBaseId }, deps as never),
    expectCode("INVALID_QUERY"),
  );
});

test("rejects unauthorized knowledge-base access", async () => {
  const { deps } = makeDeps({
    getAuthorizedKnowledgeBase: async () => null,
  });
  await assert.rejects(
    () => retrieveRelevantChunks({ userId: "user-1", query: "rotate key", knowledgeBaseId }, deps as never),
    expectCode("UNAUTHORIZED"),
  );
});

test("rejects document filters outside the knowledge base", async () => {
  const { deps } = makeDeps({
    verifyDocumentInKnowledgeBase: async () => false,
  });
  await assert.rejects(
    () =>
      retrieveRelevantChunks(
        { userId: "user-1", query: "rotate key", knowledgeBaseId, filters: { documentId } },
        deps as never,
      ),
    expectCode("UNAUTHORIZED"),
  );
});

test("propagates query embedding failures", async () => {
  const { deps } = makeDeps({
    embedQuery: async () => ({ status: "FAILED", vector: [], error: "Gemini unavailable" }),
  });
  await assert.rejects(
    () => retrieveRelevantChunks({ userId: "user-1", query: "rotate key", knowledgeBaseId }, deps as never),
    expectCode("EMBEDDING_FAILED"),
  );
});

test("rejects non-finite query vectors", async () => {
  const { deps } = makeDeps({
    embedQuery: async () => ({ status: "SUCCESS", vector: [0.1, ...Array.from({ length: 767 }, () => Number.NaN)] }),
  });
  await assert.rejects(
    () => retrieveRelevantChunks({ userId: "user-1", query: "rotate key", knowledgeBaseId }, deps as never),
    expectCode("EMBEDDING_FAILED"),
  );
});

test("propagates Qdrant search failures", async () => {
  const { deps } = makeDeps({
    search: async () => {
      throw new Error("qdrant unavailable");
    },
  });
  await assert.rejects(
    () => retrieveRelevantChunks({ userId: "user-1", query: "rotate key", knowledgeBaseId }, deps as never),
    expectCode("SEARCH_FAILED"),
  );
});

test("returns an empty array when Qdrant returns no points", async () => {
  const { deps } = makeDeps({
    search: async () => ({ points: [] }),
  });
  const result = await retrieveRelevantChunks(
    { userId: "user-1", query: "rotate key", knowledgeBaseId },
    deps as never,
  );
  assert.deepEqual(result.results, []);
});

test("passes score threshold when configured", async () => {
  const { deps, searchCalls } = makeDeps({
    retrievalConfig: { topK: 4, maxTopK: 20, maxQueryLength: 1000, scoreThreshold: 0.75 },
  });
  await retrieveRelevantChunks(
    { userId: "user-1", query: "rotate key", knowledgeBaseId },
    deps as never,
  );
  assert.equal(searchCalls[0]?.scoreThreshold, 0.75);
  assert.equal(searchCalls[0]?.limit, 4);
});
