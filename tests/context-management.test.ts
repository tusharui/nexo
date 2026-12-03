import "dotenv/config";
import assert from "node:assert/strict";
import { test } from "node:test";
import { prepareGenerationContext } from "@/lib/context/service";
import { generateGroundedAnswer } from "@/lib/generation/service";
import { directQueryRewrite } from "@/lib/query-rewriting/service";
import type { RetrievedChunk } from "@/lib/retrieval/types";

const organizationId = "11111111-1111-4111-8111-111111111111";
const knowledgeBaseId = "22222222-2222-4222-8222-222222222222";
const documentId = "33333333-3333-4333-8333-333333333333";

function chunk(id: string, content: string, score = 1 - Number(id.slice(-1)) / 10): RetrievedChunk {
  return {
    chunkId: id,
    documentId,
    documentName: "handbook.md",
    content,
    knowledgeBaseId,
    organizationId,
    score,
    retrievalSource: "dense",
    matchedSources: ["dense"],
    originalRank: 1,
    originalScore: score,
    metadata: { chunkIndex: 0, pageNumber: 1 },
  };
}

test("deduplicates chunks and assigns stable citation identifiers", () => {
  const result = prepareGenerationContext({
    question: "deletion",
    chunks: [
      chunk("a", "Alpha evidence about deletion."),
      chunk("a", "Duplicate alpha evidence."),
      chunk("b", "Beta evidence about retention.", 0.8),
    ],
    config: {
      maxPromptTokens: 2000,
      maxEvidenceTokens: 300,
      maxHistoryTokens: 100,
      maxOutputTokens: 100,
      maxEvidenceChunks: 5,
      maxHistoryMessages: 2,
      maxContextCharacters: 10_000,
      charsPerToken: 4,
    },
  });

  assert.deepEqual(
    result.sources.map((source) => [source.sourceId, source.evidenceId, source.chunkId]),
    [
      ["SOURCE_1", "E1", "a"],
      ["SOURCE_2", "E2", "b"],
    ],
  );
  assert.equal(result.diagnostics.candidateCount, 3);
  assert.equal(result.diagnostics.deduplicatedCount, 2);
  assert.equal(result.diagnostics.selectedCount, 2);
  assert.ok(result.diagnostics.excluded.some((item) => item.reason === "duplicate"));
});

test("excludes overlapping evidence while preserving complementary chunks", () => {
  const first = "The refund window is thirty days from purchase.";
  const result = prepareGenerationContext({
    question: "refund window",
    chunks: [
      chunk("a", first),
      chunk("b", `${first} Refunds are processed to the original payment method.`),
      chunk("c", "Enterprise customers have a sixty day refund window.", 0.7),
    ],
    config: {
      maxPromptTokens: 2000,
      maxEvidenceTokens: 300,
      maxHistoryTokens: 100,
      maxOutputTokens: 100,
      maxEvidenceChunks: 5,
      maxHistoryMessages: 2,
      maxContextCharacters: 10_000,
      charsPerToken: 4,
    },
  });

  assert.deepEqual(result.sources.map((source) => source.chunkId), ["a", "c"]);
  assert.ok(result.diagnostics.excluded.some((item) => item.reason === "overlap"));
});

test("respects evidence token and chunk budgets with exclusion reasons", () => {
  const chunks = Array.from({ length: 6 }, (_, index) =>
    chunk(`c${index}`, `Evidence item ${index} ${"x".repeat(120)}`, 1 - index / 10),
  );
  const result = prepareGenerationContext({
    question: "deletion",
    chunks,
    config: {
      maxPromptTokens: 2000,
      maxEvidenceTokens: 180,
      maxHistoryTokens: 100,
      maxOutputTokens: 100,
      maxEvidenceChunks: 2,
      maxHistoryMessages: 2,
      maxContextCharacters: 10_000,
      charsPerToken: 4,
    },
  });

  assert.ok(result.sources.length <= 2);
  assert.ok(result.tokenUsage.evidenceTokens <= 180);
  assert.ok(result.diagnostics.excluded.some((item) => item.reason === "max_chunks"));
  assert.equal(result.diagnostics.truncated, true);
});

test("fits conversation history into its own token budget", () => {
  const result = prepareGenerationContext({
    question: "what about enterprise",
    contextualizedQuery: "What is included in the enterprise plan?",
    chunks: [chunk("a", "Enterprise plan evidence.")],
    history: [
      { role: "user", content: "Explain the plans." },
      { role: "assistant", content: "There are three plans." },
      { role: "user", content: "What about enterprise?" },
      { role: "assistant", content: "Enterprise includes SSO." },
    ],
    config: {
      maxPromptTokens: 2000,
      maxEvidenceTokens: 300,
      maxHistoryTokens: 40,
      maxOutputTokens: 100,
      maxEvidenceChunks: 5,
      maxHistoryMessages: 2,
      maxContextCharacters: 10_000,
      charsPerToken: 4,
    },
  });

  assert.ok(result.history.length <= 2);
  assert.ok(result.tokenUsage.historyTokens <= 40);
  assert.equal(result.diagnostics.historyCount, result.history.length);
});

test("exposes context diagnostics through the generation pipeline", async () => {
  const result = await generateGroundedAnswer(
    {
      userId: "user-1",
      knowledgeBaseId,
      query: "deletion",
      topK: 3,
      contextConfig: {
        maxPromptTokens: 2000,
        maxEvidenceTokens: 300,
        maxHistoryTokens: 100,
        maxOutputTokens: 100,
        maxEvidenceChunks: 3,
        maxHistoryMessages: 2,
        maxContextCharacters: 10_000,
        charsPerToken: 4,
      },
    },
    {
      rewrite: async ({ query }: { query: string }) => directQueryRewrite(query),
      retrieve: async () => ({
        results: [
          chunk("a", "Deletion evidence."),
          chunk("b", "Retention evidence.", 0.8),
          chunk("c", "Deletion evidence.", 0.7),
        ],
      }),
      client: {
        generate: async () =>
          JSON.stringify({
            answer: "Delete it from settings.",
            citations: [
              {
                source_id: "SOURCE_1",
                chunk_id: "a",
                document_id: documentId,
                quote: "Deletion evidence",
              },
            ],
            insufficient_context: false,
          }),
      },
      config: {},
    } as never,
  );

  assert.equal(result.context?.selectedCount, 2);
  assert.ok(result.context?.excluded.some((item) => item.reason === "overlap"));
  assert.equal(result.contextTokens?.estimated, true);
  assert.equal(result.citations.length, 1);
});
