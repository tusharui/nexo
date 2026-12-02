import assert from "node:assert/strict";
import { test } from "node:test";
import { fuseRrf } from "@/lib/retrieval/rrf";
import type { RetrievedChunk, RetrievalSource } from "@/lib/retrieval/types";

function chunk(id: string, score: number, source: RetrievalSource): RetrievedChunk {
  return {
    chunkId: id,
    documentId: "33333333-3333-4333-8333-333333333333",
    documentName: "guide.md",
    content: `Content for ${id}`,
    knowledgeBaseId: "22222222-2222-4222-8222-222222222222",
    organizationId: "11111111-1111-4111-8111-111111111111",
    score,
    retrievalSource: source,
    matchedSources: [source],
    originalRank: 1,
    originalScore: score,
    metadata: { chunkIndex: 0 },
  };
}

test("combines contributions when the same chunk appears in both systems", () => {
  const result = fuseRrf({
    dense: [chunk("chunk-1", 0.91, "dense")],
    keyword: [chunk("chunk-1", 0.012, "keyword")],
    rrfConstant: 60,
    finalTopK: 5,
  });

  assert.equal(result.length, 1);
  assert.deepEqual(result[0]!.matchedSources, ["dense", "keyword"]);
  assert.deepEqual(result[0]!.dense, { rank: 1, score: 0.91 });
  assert.deepEqual(result[0]!.keyword, { rank: 1, score: 0.012 });
  assert.equal(result[0]!.originalRank, 1);
  assert.equal(result[0]!.originalScore, 0.91);
  assert.ok(Math.abs(result[0]!.score - 2 / 61) < 1e-12);
});

test("includes unique chunks from each system with deterministic tie order", () => {
  const result = fuseRrf({
    dense: [chunk("dense-1", 0.9, "dense"), chunk("dense-2", 0.8, "dense")],
    keyword: [chunk("keyword-1", 0.05, "keyword")],
    finalTopK: 10,
  });

  assert.deepEqual(
    result.map((item) => item.chunkId),
    ["dense-1", "keyword-1", "dense-2"],
  );
  assert.ok(Math.abs(result[0]!.score - 1 / 61) < 1e-12);
  assert.ok(Math.abs(result[1]!.score - 1 / 61) < 1e-12);
  assert.ok(Math.abs(result[2]!.score - 1 / 62) < 1e-12);
});

test("ranks a chunk found in both systems above single-source chunks", () => {
  const result = fuseRrf({
    dense: [chunk("a", 0.9, "dense"), chunk("b", 0.8, "dense"), chunk("c", 0.7, "dense")],
    keyword: [chunk("c", 0.03, "keyword"), chunk("a", 0.02, "keyword")],
    finalTopK: 3,
  });

  assert.deepEqual(result.map((item) => item.chunkId), ["a", "c", "b"]);
  assert.deepEqual(result[0]!.matchedSources, ["dense", "keyword"]);
});

test("uses keyword results when dense results are empty", () => {
  const result = fuseRrf({
    dense: [],
    keyword: [chunk("keyword-1", 0.1, "keyword")],
  });
  assert.equal(result.length, 1);
  assert.equal(result[0]!.retrievalSource, "keyword");
  assert.ok(Math.abs(result[0]!.score - 1 / 61) < 1e-12);
});

test("uses dense results when keyword results are empty", () => {
  const result = fuseRrf({
    dense: [chunk("dense-1", 0.9, "dense")],
    keyword: [],
  });
  assert.equal(result.length, 1);
  assert.equal(result[0]!.retrievalSource, "dense");
});

test("returns no results when both systems are empty", () => {
  assert.deepEqual(fuseRrf({ dense: [], keyword: [] }), []);
});

test("is deterministic for repeated identical inputs", () => {
  const dense = [chunk("a", 0.9, "dense"), chunk("b", 0.8, "dense")];
  const keyword = [chunk("b", 0.1, "keyword"), chunk("c", 0.05, "keyword")];
  const first = fuseRrf({ dense, keyword, rrfConstant: 10, finalTopK: 5 });
  const second = fuseRrf({ dense, keyword, rrfConstant: 10, finalTopK: 5 });
  assert.deepEqual(first, second);
  assert.deepEqual(first.map((item) => item.chunkId), ["b", "a", "c"]);
});

test("respects a custom RRF constant and a configurable final limit", () => {
  const result = fuseRrf({
    dense: [chunk("a", 0.9, "dense"), chunk("b", 0.8, "dense"), chunk("c", 0.7, "dense")],
    rrfConstant: 1,
    finalTopK: 2,
  });
  assert.deepEqual(result.map((item) => item.chunkId), ["a", "b"]);
  assert.ok(Math.abs(result[0]!.score - 1 / 2) < 1e-12);
});

test("rejects invalid RRF parameters", () => {
  assert.throws(() => fuseRrf({ rrfConstant: 0 }), RangeError);
  assert.throws(() => fuseRrf({ finalTopK: 0 }), RangeError);
});
