import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { cosineSimilarity, mmrSelect } from "@/lib/mmr/service";
import type { MMRDeps, MMRResult } from "@/lib/mmr/types";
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

function chunk(id: string, score = 1, rank = 1): RetrievedChunk {
  return {
    chunkId: id,
    documentId,
    documentName: "handbook.md",
    content: `Content of ${id}`,
    knowledgeBaseId,
    organizationId,
    score,
    retrievalSource: "dense",
    matchedSources: ["dense"],
    originalRank: rank,
    originalScore: score,
    metadata: {
      chunkIndex: rank,
      pageNumber: 1,
    },
  };
}

function vectors(entries: Record<string, number[]>): Map<string, number[]> {
  return new Map(Object.entries(entries));
}

function deps(map: Map<string, number[]>): Partial<MMRDeps> {
  return {
    fetchVectors: async () => map,
    embedQuery: async () => ({ status: "SUCCESS", vector: [1, 0] }),
  };
}

async function run(
  chunks: RetrievedChunk[],
  map: Map<string, number[]>,
  topK = 5,
  lambda = 0.7,
): Promise<MMRResult> {
  return mmrSelect(
    {
      query: "document deletion",
      chunks,
      topK,
      queryVector: [1, 0],
      knowledgeBaseId,
      organizationId,
      config: { enabled: true, lambda, candidateTopK: 20, finalTopK: topK },
    },
    deps(map),
  );
}

test("computes cosine similarity safely", () => {
  assert.equal(cosineSimilarity([1, 0], [1, 0]), 1);
  assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
  assert.equal(cosineSimilarity([0, 0], [1, 0]), 0);
  assert.equal(cosineSimilarity([1], [1, 0]), 0);
  assert.ok(Number.isFinite(cosineSimilarity([1, 2], [2, 4])));
});

test("selects the most relevant chunk first", async () => {
  const result = await run(
    [chunk("b", 0.9, 1), chunk("a", 0.8, 2)],
    vectors({ a: [1, 0], b: [0.7, 0.7] }),
  );

  assert.equal(result.results[0]?.chunkId, "a");
  assert.equal(result.diagnostics.attempted, true);
  assert.equal(result.diagnostics.selectedCount, 2);
});

test("avoids highly redundant chunks when a diverse chunk is available", async () => {
  const result = await run(
    [chunk("a", 0.99, 1), chunk("b", 0.98, 2), chunk("c", 0.5, 3)],
    vectors({ a: [1, 0], b: [0.999, 0.01], c: [0, 1] }),
    2,
    0.3,
  );

  assert.deepEqual(result.results.map((item) => item.chunkId), ["a", "c"]);
  assert.equal(result.results[0]?.mmr?.rank, 1);
  assert.equal(result.results[1]?.mmr?.rank, 2);
});

test("selects diverse chunks when relevance is similar", async () => {
  const result = await run(
    [chunk("a", 0.9, 1), chunk("b", 0.85, 2), chunk("c", 0.8, 3)],
    vectors({ a: [1, 0], b: [1, 0.01], c: [0.8, 0.6] }),
    2,
    0.3,
  );

  assert.deepEqual(result.results.map((item) => item.chunkId), ["a", "c"]);
});

test("lambda of one behaves like relevance-only selection", async () => {
  const result = await run(
    [chunk("a", 0.9, 1), chunk("b", 0.8, 2), chunk("c", 0.7, 3)],
    vectors({
      a: [1, 0],
      b: [0.9, 0.435],
      c: [0.8, 0.6],
    }),
    2,
    1,
  );

  assert.deepEqual(result.results.map((item) => item.chunkId), ["a", "b"]);
});

test("lambda of zero prioritizes diversity after the first selection", async () => {
  const result = await run(
    [chunk("a", 0.9, 1), chunk("b", 0.8, 2), chunk("c", 0.7, 3)],
    vectors({
      a: [1, 0],
      b: [1, 0.01],
      c: [0.8, 0.6],
    }),
    2,
    0,
  );

  assert.deepEqual(result.results.map((item) => item.chunkId), ["a", "c"]);
});

test("returns every candidate when the candidate count is smaller than the requested count", async () => {
  const result = await run(
    [chunk("a", 0.9, 1), chunk("b", 0.8, 2)],
    vectors({ a: [1, 0], b: [0, 1] }),
    5,
  );

  assert.deepEqual(result.results.map((item) => item.chunkId), ["a", "b"]);
  assert.equal(result.diagnostics.selectedCount, 2);
});

test("returns empty results for an empty candidate list", async () => {
  const result = await run([], vectors({}));

  assert.deepEqual(result.results, []);
  assert.equal(result.diagnostics.attempted, false);
  assert.equal(result.diagnostics.selectedCount, 0);
});

test("removes duplicate chunk ids before selection", async () => {
  const result = await run(
    [chunk("a", 0.9, 1), chunk("a", 0.8, 2), chunk("b", 0.7, 3)],
    vectors({ a: [1, 0], b: [0, 1] }),
    5,
  );

  assert.deepEqual(result.results.map((item) => item.chunkId), ["a", "b"]);
  assert.equal(result.diagnostics.candidateCount, 3);
  assert.equal(result.diagnostics.deduplicatedCount, 2);
});

test("handles missing and invalid embeddings without failing", async () => {
  const result = await run(
    [chunk("a", 0.9, 1), chunk("b", 0.8, 2), chunk("c", 0.7, 3), chunk("d", 0.6, 4)],
    vectors({ a: [1, 0], c: [0, 1], d: [1] }),
  );

  assert.equal(result.results.length, 4);
  assert.deepEqual(result.results.map((item) => item.chunkId), ["a", "c", "b", "d"]);
  assert.equal(result.diagnostics.missingVectorCount, 1);
  assert.equal(result.diagnostics.invalidVectorCount, 1);
  assert.equal(result.diagnostics.degraded, true);
});

test("keeps zero vectors finite and deterministic", async () => {
  const result = await run(
    [chunk("a", 0.9, 1), chunk("b", 0.8, 2)],
    vectors({ a: [0, 0], b: [1, 0] }),
    2,
  );

  assert.deepEqual(result.results.map((item) => item.chunkId), ["b", "a"]);
  assert.equal(result.results[0]?.mmr?.querySimilarity, 1);
  assert.equal(result.results[1]?.mmr?.querySimilarity, 0);
  assert.ok(
    result.results.every(
      (item) =>
        Number.isFinite(item.mmr?.score ?? 0) &&
        Number.isFinite(item.mmr?.querySimilarity ?? 0) &&
        Number.isFinite(item.mmr?.redundancy ?? 0),
    ),
  );
});

test("breaks tied scores deterministically by input order", async () => {
  const first = await run(
    [chunk("a", 0.9, 1), chunk("b", 0.9, 2)],
    vectors({ a: [1, 0], b: [1, 0] }),
    2,
  );
  const second = await run(
    [chunk("a", 0.9, 1), chunk("b", 0.9, 2)],
    vectors({ a: [1, 0], b: [1, 0] }),
    2,
  );

  assert.deepEqual(
    first.results.map((item) => item.chunkId),
    second.results.map((item) => item.chunkId),
  );
  assert.deepEqual(first.results.map((item) => item.chunkId), ["a", "b"]);
});

test("falls back to the original order when no candidate vector is usable", async () => {
  const result = await run(
    [chunk("a", 0.9, 1), chunk("b", 0.8, 2)],
    vectors({}),
    2,
  );

  assert.deepEqual(result.results.map((item) => item.chunkId), ["a", "b"]);
  assert.equal(result.diagnostics.fallbackUsed, true);
  assert.equal(result.diagnostics.failureCode, "NO_VALID_VECTORS");
  assert.equal(result.diagnostics.degraded, true);
});

test("returns the original order without fetching vectors when disabled", async () => {
  let fetches = 0;
  const result = await mmrSelect(
    {
      query: "document deletion",
      chunks: [chunk("a", 0.9, 1), chunk("b", 0.8, 2)],
      topK: 1,
      config: { enabled: false, lambda: 0.7, candidateTopK: 20, finalTopK: 5 },
    },
    {
      fetchVectors: async () => {
        fetches += 1;
        return new Map();
      },
      embedQuery: async () => {
        throw new Error("should not embed");
      },
    },
  );

  assert.deepEqual(result.results.map((item) => item.chunkId), ["a"]);
  assert.equal(fetches, 0);
  assert.equal(result.diagnostics.enabled, false);
  assert.equal(result.diagnostics.attempted, false);
});
