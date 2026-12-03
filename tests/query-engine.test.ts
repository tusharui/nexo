import "dotenv/config";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { HttpError } from "@/lib/http";
import { clearQueryCache, invalidateKnowledgeBase } from "@/lib/query/cache";
import { executeQuery } from "@/lib/query/engine";
import { QueryProcessingError } from "@/lib/query/processing";
import type { GenerationResult } from "@/lib/generation/types";

const base = {
  userId: "user_1",
  organizationId: "11111111-1111-4111-8111-111111111111",
  knowledgeBaseId: "22222222-2222-4222-8222-222222222222",
  query: "What is hybrid search?",
};

const answer: GenerationResult = {
  answer: "Hybrid search combines dense and keyword retrieval.",
  citations: [
    {
      sourceId: "SOURCE_1",
      chunkId: "33333333-3333-4333-8333-333333333333",
      documentId: "44444444-4444-4444-8444-444444444444",
      documentName: "guide.pdf",
      pageNumber: 4,
      quote: "dense and keyword retrieval",
    },
  ],
  insufficientContext: false,
  context: { candidateCount: 4, selectedCount: 2 } as never,
  retrieval: { searchQueries: [base.query], candidateCount: 4, mode: "hybrid" },
  usage: { promptTokens: 100, completionTokens: 20, totalTokens: 120 },
};

function historyContext() {
  return {
    conversationId: "55555555-5555-4555-8555-555555555555",
    organizationId: base.organizationId,
    userId: base.userId,
    knowledgeBaseId: base.knowledgeBaseId,
    title: "Search",
    messages: [{ role: "user" as const, content: "What is dense retrieval?" }],
    truncated: false,
    totalMessages: 1,
  };
}

afterEach(() => {
  clearQueryCache();
});

test("executes a basic question and preserves the original query", async () => {
  let calls = 0;
  const result = await executeQuery(base, {
    generate: async () => {
      calls += 1;
      return answer;
    },
  });

  assert.equal(calls, 1);
  assert.equal(result.cached, false);
  assert.equal(result.answer, answer.answer);
  assert.equal(result.processing.originalQuery, base.query);
  assert.ok(result.metrics.requestId);
  assert.equal(result.metrics.candidateCount, 4);
  assert.equal(result.metrics.contextPassageCount, 2);
  assert.equal(result.metrics.usage?.totalTokens, 120);
});

test("reuses cached results and invalidates them on document updates", async () => {
  let calls = 0;
  const deps = {
    generate: async () => {
      calls += 1;
      return answer;
    },
  };

  const first = await executeQuery(base, deps);
  const second = await executeQuery(base, deps);
  assert.equal(calls, 1);
  assert.equal(first.cached, false);
  assert.equal(second.cached, true);

  invalidateKnowledgeBase(base.knowledgeBaseId);
  const third = await executeQuery(base, deps);
  assert.equal(calls, 2);
  assert.equal(third.cached, false);
});

test("cache is isolated per user", async () => {
  let calls = 0;
  const deps = {
    generate: async () => {
      calls += 1;
      return answer;
    },
  };
  await executeQuery(base, deps);
  const other = await executeQuery({ ...base, userId: "user_2" }, deps);
  assert.equal(calls, 2);
  assert.equal(other.cached, false);
});

test("streaming requests bypass the cache and report first token", async () => {
  let calls = 0;
  let tokens = 0;
  const deps = {
    generate: async (params: { onToken?: (text: string) => void }) => {
      calls += 1;
      params.onToken?.("partial");
      return answer;
    },
  };
  for (let index = 0; index < 2; index += 1) {
    const result = await executeQuery(
      {
        ...base,
        streaming: true,
        query: `${base.query} ${index}`,
        onToken: () => {
          tokens += 1;
        },
      },
      deps,
    );
    assert.equal(result.cached, false);
  }
  assert.equal(calls, 2);
  assert.equal(tokens, 2);
});

test("conversation history is loaded with ownership checks", async () => {
  let loaded = 0;
  const result = await executeQuery(
    { ...base, conversationId: historyContext().conversationId, query: "What about its benefits?" },
    {
      loadHistory: async () => {
        loaded += 1;
        return historyContext();
      },
      generate: async () => answer,
    },
  );
  assert.equal(loaded, 1);
  assert.ok(["follow_up", "ambiguous", "standalone", "clarification"].includes(result.processing.queryType));
  assert.ok(result.processing.reasons.length > 0);
});

test("missing conversation is rejected", async () => {
  await assert.rejects(
    () =>
      executeQuery(
        { ...base, conversationId: historyContext().conversationId },
        { loadHistory: async () => null, generate: async () => answer },
      ),
    (error: unknown) => error instanceof HttpError && error.status === 404,
  );
});

test("completed answers are persisted only once for the conversation", async () => {
  let persisted = 0;
  const result = await executeQuery(
    { ...base, conversationId: historyContext().conversationId, persist: true },
    {
      loadHistory: async () => historyContext(),
      generate: async () => answer,
      persist: async () => {
        persisted += 1;
        return {
          userMessageId: "user-message",
          assistantMessageId: "assistant-message",
          citations: [],
        };
      },
    },
  );
  assert.equal(persisted, 1);
  assert.equal(result.persisted?.assistantMessageId, "assistant-message");
});

test("database persistence failures propagate", async () => {
  await assert.rejects(
    () =>
      executeQuery(
        { ...base, conversationId: historyContext().conversationId, persist: true },
        {
          loadHistory: async () => historyContext(),
          generate: async () => answer,
          persist: async () => {
            throw new Error("database unavailable");
          },
        },
      ),
    /database unavailable/,
  );
});

test("empty and oversized questions are rejected before retrieval", async () => {
  let calls = 0;
  const deps = { generate: async () => {
    calls += 1;
    return answer;
  } };
  await assert.rejects(
    () => executeQuery({ ...base, query: "   " }, deps),
    QueryProcessingError,
  );
  await assert.rejects(
    () => executeQuery({ ...base, query: "x".repeat(20_001) }, deps),
    QueryProcessingError,
  );
  assert.equal(calls, 0);
});

test("generation failures propagate without caching", async () => {
  await assert.rejects(
    () =>
      executeQuery(base, {
        generate: async () => {
          throw new Error("Gemini unavailable");
        },
      }),
    /Gemini unavailable/,
  );
  assert.equal((await executeQuery(base, { generate: async () => answer })).cached, false);
});

test("aborted requests do not persist partial answers", async () => {
  let persisted = 0;
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    () =>
      executeQuery(
        {
          ...base,
          conversationId: historyContext().conversationId,
          persist: true,
          abortSignal: controller.signal,
        },
        {
          loadHistory: async () => historyContext(),
          generate: async () => answer,
          persist: async () => {
            persisted += 1;
            return {
              userMessageId: null,
              assistantMessageId: "assistant-message",
              citations: [],
            };
          },
        },
      ),
    (error: unknown) => error instanceof HttpError && error.status === 499,
  );
  assert.equal(persisted, 0);
});
