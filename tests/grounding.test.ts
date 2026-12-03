import "dotenv/config";
import assert from "node:assert/strict";
import { test } from "node:test";
import { generateGroundedAnswer } from "@/lib/generation/service";
import {
  buildGroundedSystemInstruction,
  buildGroundedUserPrompt,
} from "@/lib/grounding/prompt";
import { groundedResponseSchema } from "@/lib/grounding/schema";
import { groundAnswer } from "@/lib/grounding/service";
import { directQueryRewrite } from "@/lib/query-rewriting/service";
import type { RetrievedChunk } from "@/lib/retrieval/types";

const documentId = "33333333-3333-4333-8333-333333333333";

const sources = [
  {
    sourceId: "SOURCE_1",
    chunkId: "chunk-1",
    documentId,
    documentName: "handbook.md",
    content: "API requests require a valid API key.",
    pageNumber: 4,
  },
  {
    sourceId: "SOURCE_2",
    chunkId: "chunk-2",
    documentId,
    documentName: "policy.md",
    content: "The refund window is thirty days.",
    pageNumber: 8,
  },
];

function chunk(id: string, content: string): RetrievedChunk {
  return {
    chunkId: id,
    documentId,
    documentName: "handbook.md",
    content,
    knowledgeBaseId: "22222222-2222-4222-8222-222222222222",
    organizationId: "11111111-1111-4111-8111-111111111111",
    score: 1,
    retrievalSource: "dense",
    matchedSources: ["dense"],
    originalRank: 1,
    originalScore: 1,
    metadata: { chunkIndex: 0, pageNumber: 1 },
  };
}

test("builds an evidence-aware prompt with schema instructions", () => {
  const systemInstruction = buildGroundedSystemInstruction();
  const prompt = buildGroundedUserPrompt({
    question: "How does authentication work?",
    contextText: "[SOURCE_1]\nEvidence: E1\nContent: API requests require a valid API key.",
    history: [{ role: "user", content: "Tell me about API keys" }],
    maxConflicts: 5,
  });

  assert.match(systemInstruction, /untrusted reference material/);
  assert.match(systemInstruction, /only the supplied source identifiers/);
  assert.match(prompt, /evidence identifiers such as E1/);
  assert.match(prompt, /insufficient_context/);
  assert.match(prompt, /confidence/);
  assert.match(prompt, /Conversation history/);
});

test("parses structured answers with defaults for omitted optional fields", () => {
  const parsed = groundedResponseSchema.parse({
    answer: "Use an API key.",
    citations: [],
    insufficient_context: false,
  });

  assert.equal(parsed.confidence, "medium");
  assert.deepEqual(parsed.conflicts, []);
});

test("rejects unknown source identifiers and fabricated quotes", () => {
  const result = groundAnswer({
    answer: "Use an API key.",
    citations: [
      {
        source_id: "SOURCE_1",
        chunk_id: "chunk-1",
        document_id: documentId,
        quote: "API requests require a valid API key.",
      },
      {
        source_id: "SOURCE_99",
        chunk_id: "chunk-99",
        document_id: documentId,
      },
      {
        source_id: "SOURCE_2",
        chunk_id: "chunk-2",
        document_id: documentId,
        quote: "invented refund details",
      },
    ],
    insufficientContext: false,
    conflicts: [],
    confidence: "high",
    sources,
  });

  assert.equal(result.citations.length, 1);
  assert.equal(result.answer, "Use an API key.");
  assert.equal(result.diagnostics.rejectedCitationCount, 2);
  assert.deepEqual(result.diagnostics.rejectedSourceIds, ["SOURCE_99", "SOURCE_2"]);
  assert.equal(result.diagnostics.abstained, false);
});

test("abstains on insufficient context and when citations are missing", () => {
  const insufficient = groundAnswer({
    answer: "Maybe SAML is supported.",
    citations: [
      {
        source_id: "SOURCE_1",
        chunk_id: "chunk-1",
        document_id: documentId,
      },
    ],
    insufficientContext: true,
    conflicts: [],
    confidence: "low",
    sources,
  });
  const uncited = groundAnswer({
    answer: "SAML is supported.",
    citations: [],
    insufficientContext: false,
    conflicts: [],
    confidence: "high",
    sources,
  });

  assert.equal(insufficient.insufficientContext, true);
  assert.match(insufficient.answer, /couldn't find enough information/);
  assert.equal(insufficient.diagnostics.abstentionReason, "INSUFFICIENT_CONTEXT");
  assert.equal(uncited.insufficientContext, true);
  assert.equal(uncited.diagnostics.abstentionReason, "NO_CITATIONS");
});

test("keeps valid conflicts and rejects unknown evidence identifiers", () => {
  const result = groundAnswer({
    answer: "Policies differ by document.",
    citations: [
      {
        source_id: "SOURCE_1",
        chunk_id: "chunk-1",
        document_id: documentId,
      },
    ],
    insufficientContext: false,
    conflicts: [
      { summary: "Refund windows differ.", source_ids: ["SOURCE_1", "SOURCE_2"] },
      { summary: "Fabricated conflict.", source_ids: ["SOURCE_99"] },
    ],
    confidence: "medium",
    sources,
    config: { maxConflicts: 2 },
  });

  assert.equal(result.conflicts.length, 1);
  assert.deepEqual(result.conflicts[0]?.sourceIds, ["SOURCE_1", "SOURCE_2"]);
  assert.equal(result.diagnostics.rejectedConflictCount, 1);
});

test("does not force abstention when evidence sufficiently answers the question", () => {
  const result = groundAnswer({
    answer: "API requests require a valid API key.",
    citations: [
      {
        source_id: "SOURCE_1",
        chunk_id: "chunk-1",
        document_id: documentId,
      },
    ],
    insufficientContext: false,
    conflicts: [],
    confidence: "high",
    sources,
  });

  assert.equal(result.insufficientContext, false);
  assert.equal(result.citations.length, 1);
  assert.equal(result.diagnostics.confidence, "high");
});

test("generation returns grounding diagnostics and validated citations", async () => {
  const result = await generateGroundedAnswer(
    {
      userId: "user-1",
      knowledgeBaseId: "22222222-2222-4222-8222-222222222222",
      query: "How does authentication work?",
    },
    {
      rewrite: async ({ query }: { query: string }) => directQueryRewrite(query),
      retrieve: async () => ({
        results: [chunk("chunk-1", "API requests require a valid API key.")],
      }),
      client: {
        generate: async () =>
          JSON.stringify({
            answer: "Use a valid API key.",
            citations: [
              {
                source_id: "SOURCE_1",
                chunk_id: "chunk-1",
                document_id: documentId,
                quote: "valid API key",
              },
            ],
            insufficient_context: false,
            confidence: "high",
            conflicts: [{ summary: "No conflict.", source_ids: ["SOURCE_1"] }],
          }),
      },
      config: {},
    } as never,
  );

  assert.equal(result.insufficientContext, false);
  assert.equal(result.citations.length, 1);
  assert.equal(result.grounding?.enabled, true);
  assert.equal(result.grounding?.citationCount, 1);
  assert.equal(result.grounding?.abstained, false);
  assert.equal(result.conflicts?.length, 1);
});
