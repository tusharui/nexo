import "dotenv/config";
import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { hybridRetrieve } from "@/lib/retrieval/hybrid";
import { multiQueryHybridRetrieve } from "@/lib/retrieval/multi-query";
import { fuseRankedLists } from "@/lib/retrieval/rrf";
import { RetrievalError } from "@/lib/retrieval/errors";
import type { RetrievedChunk } from "@/lib/retrieval/types";

const organizationId = "11111111-1111-4111-8111-111111111111";
const knowledgeBaseId = "22222222-2222-4222-8222-222222222222";
const documentId = "33333333-3333-4333-8333-333333333333";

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

function chunk(id: string, score = 0.9, document = documentId): RetrievedChunk {
  return {
    chunkId: id,
    documentId: document,
    documentName: "guide.md",
    content: `Content of ${id}`,
    knowledgeBaseId,
    organizationId,
    score,
    retrievalSource: "dense",
    matchedSources: ["dense"],
    originalRank: 1,
    originalScore: score,
    dense: { rank: 1, score },
    metadata: { chunkIndex: 0 },
  };
}

function retrievalResult(chunks: RetrievedChunk[]) {
  return {
    results: chunks,
    diagnostics: {
      mode: "hybrid" as const,
      totalDurationMs: 1,
      dense: {
        attempted: true,
        succeeded: true,
        durationMs: 1,
        resultCount: chunks.length,
        filteredOutCount: 0,
      },
      keyword: {
        attempted: true,
        succeeded: true,
        durationMs: 1,
        resultCount: chunks.length,
        filteredOutCount: 0,
      },
      fusedCount: chunks.length,
      degraded: false,
      failures: [],
    },
  };
}

test("fuses rankings from multiple search queries through RRF", () => {
  const results = fuseRankedLists({
    rankings: [
      { chunks: [chunk("shared"), chunk("first-only")] },
      { chunks: [chunk("shared"), chunk("second-only")] },
    ],
    rrfConstant: 60,
    finalTopK: 5,
  });

  assert.equal(results[0]?.chunkId, "shared");
  assert.equal(results[0]?.matchedLists, 2);
  assert.ok(Math.abs(results[0]!.score - 2 / 61) < 1e-12);
  assert.deepEqual(
    results.map((item) => item.chunkId),
    ["shared", "first-only", "second-only"],
  );
});

test("merges multiple queries while preserving metadata filters", async () => {
  const seen: Array<Record<string, unknown>> = [];
  const response = await multiQueryHybridRetrieve(
    {
      userId: "user-1",
      query: "document deletion",
      knowledgeBaseId,
      queries: [
        "Document deletion workflow",
        "Removing document chunks from Qdrant",
        "document deletion workflow",
      ],
      filters: { documentId },
      hybridConfig: {
        mode: "hybrid",
        denseTopK: 5,
        keywordTopK: 10,
        finalTopK: 5,
        rrfConstant: 60,
        denseEnabled: true,
        keywordEnabled: true,
        maxQueryLength: 1000,
        language: "english",
      },
    },
    {
      retrieve: async (input) => {
        seen.push(input as unknown as Record<string, unknown>);
        return retrievalResult([chunk("shared"), chunk(String(input.query))]);
      },
    },
  );

  assert.equal(seen.length, 2);
  for (const input of seen) {
    assert.equal((input.filters as { documentId: string }).documentId, documentId);
    assert.equal(input.knowledgeBaseId, knowledgeBaseId);
    assert.equal(input.userId, "user-1");
  }
  assert.equal(response.diagnostics.multiQuery?.queryCount, 2);
  assert.equal(response.diagnostics.multiQuery?.succeededCount, 2);
  assert.equal(response.results[0]?.chunkId, "shared");
});

test("uses the surviving query when another query fails", async () => {
  const response = await multiQueryHybridRetrieve(
    {
      userId: "user-1",
      query: "deletion",
      knowledgeBaseId,
      queries: ["deletion workflow", "deletion cleanup"],
    },
    {
      retrieve: async (input) => {
        if (input.query === "deletion cleanup") throw new Error("qdrant down");
        return retrievalResult([chunk("workflow")]);
      },
    },
  );

  assert.deepEqual(response.results.map((item) => item.chunkId), ["workflow"]);
  assert.equal(response.diagnostics.degraded, true);
  assert.equal(response.diagnostics.multiQuery?.failedCount, 1);
});

test("propagates failure when every query fails", async () => {
  await assert.rejects(
    () =>
      multiQueryHybridRetrieve(
        {
          userId: "user-1",
          query: "deletion",
          knowledgeBaseId,
          queries: ["deletion workflow", "deletion cleanup"],
        },
        {
          retrieve: async () => {
            throw new RetrievalError("SEARCH_FAILED", "down", true);
          },
        },
      ),
    (error: unknown) => error instanceof RetrievalError && error.code === "SEARCH_FAILED",
  );
});

test("rejects an empty query list", async () => {
  await assert.rejects(
    () =>
      multiQueryHybridRetrieve(
        { userId: "user-1", query: "deletion", knowledgeBaseId, queries: [] },
        { retrieve: hybridRetrieve },
      ),
    (error: unknown) => error instanceof RetrievalError && error.code === "INVALID_QUERY",
  );
});

test("returns the single query result without re-ranking its scores", async () => {
  const response = await multiQueryHybridRetrieve(
    {
      userId: "user-1",
      query: "deletion",
      knowledgeBaseId,
      queries: ["document deletion workflow"],
    },
    {
      retrieve: async () => retrievalResult([chunk("workflow", 0.72)]),
    },
  );

  assert.equal(response.results[0]?.score, 0.72);
  assert.equal(response.diagnostics.multiQuery?.queryCount, 1);
});
