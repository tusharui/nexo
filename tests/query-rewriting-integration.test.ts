import "dotenv/config";
import assert from "node:assert/strict";
import { test } from "node:test";
import { generateGroundedAnswer } from "@/lib/generation/service";
import type { QueryRewriteResult } from "@/lib/query-rewriting/types";
import type { RetrievedChunk, RetrievalQueryInput } from "@/lib/retrieval/types";

const knowledgeBaseId = "22222222-2222-4222-8222-222222222222";
const documentId = "33333333-3333-4333-8333-333333333333";
const chunkOneId = "44444444-4444-4444-8444-444444444444";
const chunkTwoId = "55555555-5555-4555-8555-555555555555";

function chunk(id: string, content: string, score: number): RetrievedChunk {
  return {
    chunkId: id,
    documentId,
    documentName: "pricing.md",
    content,
    knowledgeBaseId,
    organizationId: "11111111-1111-4111-8111-111111111111",
    score,
    retrievalSource: "dense",
    matchedSources: ["dense"],
    originalRank: 1,
    originalScore: score,
    metadata: { chunkIndex: 0 },
  };
}

function rewriteResult(query: string): QueryRewriteResult {
  return {
    originalQuery: query,
    rewrittenQuery: "Explain NEXO enterprise plan pricing and features.",
    standaloneQuery: "Explain NEXO enterprise plan pricing and features.",
    isFollowUp: true,
    resolvedReferences: ["the enterprise plan"],
    clarificationNeeded: false,
    additionalQueries: ["NEXO enterprise plan billing details"],
    searchQueries: [
      "Explain NEXO enterprise plan pricing and features.",
      "NEXO enterprise plan billing details",
    ],
    queryType: "follow_up",
    requiresRewriting: true,
    usedFallback: false,
    classification: {
      queryType: "follow_up",
      requiresRewriting: true,
      shouldExpand: true,
      reasons: ["contextual_reference"],
    },
    diagnostics: {
      durationMs: 10,
      model: "gemini-4-hydrogen",
      skipped: false,
      usedFallback: false,
      usage: {
        promptTokens: 10,
        completionTokens: 20,
        totalTokens: 30,
        estimatedCostUsd: 0.00001,
        estimated: true,
      },
    },
  };
}

test("retrieves every rewritten search query while preserving the original answer question", async () => {
  const query = "What about the enterprise one?";
  const retrievedQueries: string[] = [];
  let prompt = "";

  const result = await generateGroundedAnswer(
    {
      userId: "user-1",
      knowledgeBaseId,
      query,
      documentId,
      history: [
        { role: "user", content: "Explain NEXO's pricing plans." },
        { role: "assistant", content: "NEXO offers Basic, Pro and Enterprise plans." },
      ],
    },
    {
      rewrite: async () => rewriteResult(query),
      retrieve: async (input: RetrievalQueryInput) => {
        retrievedQueries.push(input.query);
        assert.equal(input.filters?.documentId, documentId);
        return {
          results: [
            input.query.includes("billing")
              ? chunk(chunkTwoId, "Enterprise billing is annual.", 0.8)
              : chunk(chunkOneId, "The enterprise plan costs $99.", 0.9),
          ],
        };
      },
      client: {
        generate: async (params: { userPrompt: string }) => {
          prompt = params.userPrompt;
          return JSON.stringify({
            answer: "The enterprise plan costs $99.",
            citations: [
              {
                source_id: "SOURCE_1",
                chunk_id: chunkOneId,
                document_id: documentId,
                quote: "The enterprise plan costs $99.",
              },
            ],
            insufficient_context: false,
          });
        },
      },
      config: {},
    } as never,
  );

  assert.deepEqual(retrievedQueries, [
    "Explain NEXO enterprise plan pricing and features.",
    "NEXO enterprise plan billing details",
  ]);
  assert.match(prompt, /What about the enterprise one\?/);
  assert.doesNotMatch(prompt, /Question:\nExplain NEXO enterprise plan pricing/);
  assert.equal(result.citations.length, 1);
  assert.equal(result.queryRewrite?.rewrittenQuery, rewriteResult(query).rewrittenQuery);
});

test("continues retrieval with the original query when rewriting throws", async () => {
  const query = "What about the enterprise one?";
  const retrievedQueries: string[] = [];

  const result = await generateGroundedAnswer(
    {
      userId: "user-1",
      knowledgeBaseId,
      query,
      history: [{ role: "user", content: "Explain NEXO's pricing plans." }],
    },
    {
      rewrite: async () => {
        throw new Error("rewrite unavailable");
      },
      retrieve: async (input: RetrievalQueryInput) => {
        retrievedQueries.push(input.query);
        return {
          results: [chunk(chunkOneId, "The enterprise plan costs $99.", 0.9)],
        };
      },
      client: {
        generate: async () =>
          JSON.stringify({
            answer: "The enterprise plan costs $99.",
            citations: [
              {
                source_id: "SOURCE_1",
                chunk_id: chunkOneId,
                document_id: documentId,
                quote: "The enterprise plan costs $99.",
              },
            ],
            insufficient_context: false,
          }),
      },
      config: {},
    } as never,
  );

  assert.deepEqual(retrievedQueries, [query]);
  assert.equal(result.queryRewrite?.usedFallback, true);
  assert.equal(result.queryRewrite?.rewrittenQuery, query);
});

test("uses the rewritten query as the only retrieval query when no expansion is generated", async () => {
  const query = "What about the enterprise one?";
  const rewrite = rewriteResult(query);
  const single = {
    ...rewrite,
    additionalQueries: [],
    searchQueries: [rewrite.rewrittenQuery],
  };
  const retrievedQueries: string[] = [];

  await generateGroundedAnswer(
    {
      userId: "user-1",
      knowledgeBaseId,
      query,
      history: [{ role: "user", content: "Explain NEXO's pricing plans." }],
    },
    {
      rewrite: async () => single,
      retrieve: async (input: RetrievalQueryInput) => {
        retrievedQueries.push(input.query);
        return { results: [chunk(chunkOneId, "The enterprise plan costs $99.", 0.9)] };
      },
      client: {
        generate: async () =>
          JSON.stringify({
            answer: "The enterprise plan costs $99.",
            citations: [
              {
                source_id: "SOURCE_1",
                chunk_id: chunkOneId,
                document_id: documentId,
                quote: "The enterprise plan costs $99.",
              },
            ],
            insufficient_context: false,
          }),
      },
      config: {},
    } as never,
  );

  assert.deepEqual(retrievedQueries, [rewrite.rewrittenQuery]);
});
