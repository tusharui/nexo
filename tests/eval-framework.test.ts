import "dotenv/config";
import assert from "node:assert/strict";
import { test } from "node:test";
import { goldenDataset } from "@/lib/eval/golden-dataset";
import { evaluateGeneration } from "@/lib/eval/generation-metrics";
import {
  hitRateAtK,
  evaluateRetrieval,
  ndcgAtK,
  precisionAtK,
  recallAtK,
  reciprocalRank,
} from "@/lib/eval/retrieval-metrics";
import { compareEvalReports, evaluateRag } from "@/lib/eval/runner";

test("golden dataset covers all required question categories", () => {
  const categories = new Set(goldenDataset.map((entry) => entry.category));
  for (const category of [
    "simple",
    "complex",
    "multi_hop",
    "multi_passage",
    "ambiguous",
    "follow_up",
    "insufficient",
    "numerical",
    "comparison",
    "irrelevant",
  ]) {
    assert.ok(categories.has(category as never), `missing ${category}`);
  }
  assert.ok(goldenDataset.every((entry) => entry.manualReview));
});

test("retrieval metrics compute precision, recall, hit rate, MRR and nDCG", () => {
  const retrieved = ["c2", "c1", "c3", "c9", "c10"];
  const relevant = ["c1", "c2", "c4"];
  assert.equal(precisionAtK(retrieved, relevant, 5), 2 / 5);
  assert.equal(recallAtK(retrieved, relevant, 5), 2 / 3);
  assert.equal(hitRateAtK(retrieved, relevant, 5), 1);
  assert.equal(reciprocalRank(retrieved, relevant), 1);
  const graded = { c1: 2, c2: 1, c3: 0, c4: 2, c9: 0, c10: 0 };
  assert.ok(ndcgAtK(retrieved, graded, 5) > 0 && ndcgAtK(retrieved, graded, 5) <= 1);

  const aggregate = evaluateRetrieval([
    { queryId: "q1", retrievedChunkIds: retrieved, relevantChunkIds: relevant },
    { queryId: "q2", retrievedChunkIds: ["x"], relevantChunkIds: ["y"] },
  ], 5);
  assert.equal(aggregate.runCount, 2);
  assert.equal(aggregate.hitRateAtK, 0.5);
  assert.equal(aggregate.mrr, 0.5);
});

test("generation metrics penalize unsupported answers and invalid citations", () => {
  const metrics = evaluateGeneration([
    {
      queryId: "good",
      answer: "Hybrid search uses dense embeddings and keyword full text search.",
      expectedAnswer: "Hybrid search uses dense embeddings and keyword full text search.",
      answerKeywords: ["hybrid", "dense", "keyword"],
      contextText: "Hybrid search uses dense embeddings and keyword full text search.",
      query: "What is hybrid search?",
      citations: [{ documentId: "d1", chunkId: "c1" }],
      availableSources: [{ documentId: "d1", chunkId: "c1" }],
      insufficientContext: false,
    },
    {
      queryId: "bad",
      answer: "The policy is fully refundable within thirty days.",
      expectedAnswer: "The documents do not contain enough information.",
      answerKeywords: ["not enough", "documents"],
      contextText: "Hybrid search combines dense and keyword retrieval.",
      query: "What is the refund policy?",
      citations: [{ documentId: "fabricated", chunkId: "fabricated" }],
      availableSources: [{ documentId: "d1", chunkId: "c1" }],
      insufficientContext: false,
    },
  ]);

  const good = metrics.perQuery.find((entry) => entry.queryId === "good")!;
  const bad = metrics.perQuery.find((entry) => entry.queryId === "bad")!;
  assert.ok(good.faithfulness > bad.faithfulness);
  assert.ok(good.citationCorrectness > bad.citationCorrectness);
  assert.ok(bad.hallucinationRate > good.hallucinationRate);
  assert.ok(good.answerCorrectness > bad.answerCorrectness);
});

test("evaluation runner produces reproducible reports and comparisons", async () => {
  const cases = goldenDataset.slice(0, 2);
  const report = await evaluateRag({
    cases,
    label: "baseline",
    k: 3,
    configFingerprint: { model: "gemini-4-hydrogen" },
    retrieve: async (testCase) => ({
      retrievedChunkIds: testCase.relevantMarkers.length > 0 ? ["c1", "c2"] : [],
      gradedRelevance: { c1: 1, c2: 1 },
      contextText: testCase.expectedAnswer,
      availableSources: [{ documentId: "d1", chunkId: "c1" }],
    }),
    generate: async (testCase) => ({
      answer: testCase.expectedAnswer,
      citations: [{ documentId: "d1", chunkId: "c1" }],
      insufficientContext: false,
    }),
  });

  assert.equal(report.label, "baseline");
  assert.equal(report.cases.length, 2);
  assert.equal(report.failures.length, 0);
  assert.equal(report.retrieval.k, 3);
  assert.equal(report.configFingerprint.model, "gemini-4-hydrogen");

  const candidate = { ...report, label: "optimized", retrieval: { ...report.retrieval, mrr: report.retrieval.mrr + 0.1 } };
  const comparison = compareEvalReports(report, candidate);
  assert.equal(comparison.candidate, "optimized");
  assert.ok(comparison.retrieval.mrr > 0);
});
