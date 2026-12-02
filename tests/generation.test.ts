import "dotenv/config";
import assert from "node:assert/strict";
import { test } from "node:test";
import { GenerationError } from "@/lib/generation/errors";
import { RetrievalError } from "@/lib/retrieval/errors";
import { generateGroundedAnswer } from "@/lib/generation/service";
import type { GenerationCitation } from "@/lib/generation/types";

const knowledgeBaseId = "22222222-2222-4222-8222-222222222222";
const documentId = "33333333-3333-4333-8333-333333333333";
const chunkOneId = "44444444-4444-4444-8444-444444444444";
const chunkTwoId = "55555555-5555-4555-8555-555555555555";

function retrievalResult(chunks: Array<Record<string, unknown>>) {
  return {
    results: chunks.map((chunk) => ({
      chunkId: chunk.chunkId,
      documentId: chunk.documentId ?? documentId,
      documentName: chunk.documentName ?? "guide.md",
      content: chunk.content,
      score: chunk.score ?? 0.9,
      metadata: {
        chunkIndex: chunk.chunkIndex ?? 0,
        pageNumber: chunk.pageNumber,
        sectionHeading: chunk.sectionHeading,
        startChar: chunk.startChar ?? 0,
        endChar: chunk.endChar ?? 10,
        characterCount: chunk.characterCount ?? 10,
      },
    })),
  };
}

function makeDeps(overrides: Record<string, unknown> = {}) {
  const clientCalls: string[] = [];
  const deps = {
    retrieve: async () =>
      retrievalResult([
        {
          chunkId: chunkOneId,
          content: "API requests require a valid API key.",
          pageNumber: 4,
          sectionHeading: "Authentication",
          score: 0.95,
        },
        {
          chunkId: chunkTwoId,
          content: "Rotate keys from the security settings page.",
          pageNumber: 8,
          sectionHeading: "Security",
          score: 0.88,
        },
      ]),
    client: {
      generate: async (params: { userPrompt: string }) => {
        clientCalls.push(params.userPrompt);
        return JSON.stringify({
          answer: "NEXO supports API-key authentication.",
          citations: [
            {
              source_id: "SOURCE_1",
              chunk_id: chunkOneId,
              document_id: documentId,
              page_number: 4,
              quote: "API requests require a valid API key.",
            },
          ],
          insufficient_context: false,
        });
      },
    },
    config: {},
    ...overrides,
  };
  return { deps, clientCalls };
}

test("generates a grounded answer with validated citations", async () => {
  const { deps } = makeDeps();
  const result = await generateGroundedAnswer(
    { userId: "user-1", knowledgeBaseId, query: "How does authentication work?" },
    deps as never,
  );

  assert.equal(result.answer, "NEXO supports API-key authentication.");
  assert.equal(result.insufficientContext, false);
  assert.equal(result.citations.length, 1);
  assert.equal(result.citations[0]?.chunkId, chunkOneId);
  assert.equal(result.citations[0]?.pageNumber, 4);
  assert.equal(result.citations[0]?.quote, "API requests require a valid API key.");
});

test("returns multiple validated citations", async () => {
  const { deps } = makeDeps({
    client: {
      generate: async () =>
        JSON.stringify({
          answer: "Use an API key and rotate it in settings.",
          citations: [
            {
              source_id: "SOURCE_1",
              chunk_id: chunkOneId,
              document_id: documentId,
              page_number: 4,
              quote: "API requests require a valid API key.",
            },
            {
              source_id: "SOURCE_2",
              chunk_id: chunkTwoId,
              document_id: documentId,
              page_number: 8,
              quote: "Rotate keys from the security settings page.",
            },
          ],
          insufficient_context: false,
        }),
    },
  });

  const result = await generateGroundedAnswer(
    { userId: "user-1", knowledgeBaseId, query: "How do I authenticate and rotate keys?" },
    deps as never,
  );

  assert.equal(result.citations.length, 2);
  assert.deepEqual(
    result.citations.map((citation: GenerationCitation) => citation.chunkId),
    [chunkOneId, chunkTwoId],
  );
});

test("abstains when no chunks are retrieved", async () => {
  const { deps, clientCalls } = makeDeps({
    retrieve: async () => ({ results: [] }),
  });

  const result = await generateGroundedAnswer(
    { userId: "user-1", knowledgeBaseId, query: "Does it support SAML?" },
    deps as never,
  );

  assert.equal(result.answer, "I couldn't find enough information in your uploaded documents to answer this question.");
  assert.equal(result.insufficientContext, true);
  assert.deepEqual(result.citations, []);
  assert.equal(clientCalls.length, 0);
});

test("abstains when Gemini reports insufficient context", async () => {
  const { deps } = makeDeps({
    client: {
      generate: async () =>
        JSON.stringify({
          answer: "Not enough evidence.",
          citations: [],
          insufficient_context: true,
        }),
    },
  });

  const result = await generateGroundedAnswer(
    { userId: "user-1", knowledgeBaseId, query: "What is the SAML policy?" },
    deps as never,
  );

  assert.equal(result.insufficientContext, true);
  assert.deepEqual(result.citations, []);
});

test("drops citations that reference chunks not supplied to Gemini", async () => {
  const { deps } = makeDeps({
    client: {
      generate: async () =>
        JSON.stringify({
          answer: "Unsupported claim.",
          citations: [
            {
              source_id: "SOURCE_99",
              chunk_id: "unknown-chunk",
              document_id: documentId,
              page_number: 1,
              quote: "invented",
            },
          ],
          insufficient_context: false,
        }),
    },
  });

  const result = await generateGroundedAnswer(
    { userId: "user-1", knowledgeBaseId, query: "Unsupported question" },
    deps as never,
  );

  assert.deepEqual(result.citations, []);
  assert.equal(result.insufficientContext, true);
});

test("handles malformed Gemini JSON safely", async () => {
  const { deps } = makeDeps({
    client: {
      generate: async () => "not json",
    },
  });

  const result = await generateGroundedAnswer(
    { userId: "user-1", knowledgeBaseId, query: "What is the policy?" },
    deps as never,
  );

  assert.equal(result.insufficientContext, true);
  assert.deepEqual(result.citations, []);
});

test("propagates Gemini timeouts", async () => {
  const { deps } = makeDeps({
    client: {
      generate: async () => {
        throw new GenerationError("TIMEOUT", "Gemini request timed out", true);
      },
    },
  });

  await assert.rejects(
    () => generateGroundedAnswer({ userId: "user-1", knowledgeBaseId, query: "Question" }, deps as never),
    (error: unknown) => error instanceof GenerationError && error.code === "TIMEOUT",
  );
});

test("propagates Gemini rate limits", async () => {
  const { deps } = makeDeps({
    client: {
      generate: async () => {
        throw new GenerationError("RATE_LIMITED", "Gemini rate limit exceeded", true);
      },
    },
  });

  await assert.rejects(
    () => generateGroundedAnswer({ userId: "user-1", knowledgeBaseId, query: "Question" }, deps as never),
    (error: unknown) => error instanceof GenerationError && error.code === "RATE_LIMITED",
  );
});

test("propagates unauthorized retrieval", async () => {
  const { deps } = makeDeps({
    retrieve: async () => {
      throw new Error("UNAUTHORIZED");
    },
  });

  // Replace with a retrieval error by wrapping in the service's expected shape.
  const wrappedDeps = {
    ...deps,
    retrieve: async () => {
      const { RetrievalError } = await import("@/lib/retrieval/errors");
      throw new RetrievalError("UNAUTHORIZED", "Knowledge base not found or not authorized", false);
    },
  };

  await assert.rejects(
    () => generateGroundedAnswer({ userId: "user-1", knowledgeBaseId, query: "Question" }, wrappedDeps as never),
    (error: unknown) => error instanceof RetrievalError && error.code === "UNAUTHORIZED",
  );
});

test("handles an empty Gemini response", async () => {
  const { deps } = makeDeps({
    client: {
      generate: async () => {
        throw new GenerationError("EMPTY_RESPONSE", "Gemini returned an empty response", true);
      },
    },
  });

  await assert.rejects(
    () => generateGroundedAnswer({ userId: "user-1", knowledgeBaseId, query: "Question" }, deps as never),
    (error: unknown) => error instanceof GenerationError && error.code === "EMPTY_RESPONSE",
  );
});

test("drops citations whose quote is not present in the source", async () => {
  const { deps } = makeDeps({
    client: {
      generate: async () =>
        JSON.stringify({
          answer: "Grounded answer.",
          citations: [
            {
              source_id: "SOURCE_1",
              chunk_id: chunkOneId,
              document_id: documentId,
              page_number: 4,
              quote: "this quote does not exist",
            },
          ],
          insufficient_context: false,
        }),
    },
  });

  const result = await generateGroundedAnswer(
    { userId: "user-1", knowledgeBaseId, query: "Question" },
    deps as never,
  );

  assert.equal(result.citations.length, 0);
  assert.equal(result.insufficientContext, true);
});
