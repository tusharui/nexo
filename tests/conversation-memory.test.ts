import "dotenv/config";
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConversationHistory } from "@/lib/conversation/history";
import { contextualizeQuery } from "@/lib/conversation/service";

const organizationId = "11111111-1111-4111-8111-111111111111";
const userId = "user-1";
const conversationId = "22222222-2222-4222-8222-222222222222";
const knowledgeBaseId = "33333333-3333-4333-8333-333333333333";

const history = [
  { role: "user" as const, content: "Explain NEXO's pricing plans." },
  {
    role: "assistant" as const,
    content: "NEXO offers Basic, Pro and Enterprise plans.",
  },
];

test("loads authorized conversation history with the knowledge base", async () => {
  let authorized = false;
  const context = await loadConversationHistory(
    {
      organizationId,
      userId,
      conversationId,
      config: { maxHistoryMessages: 8, maxHistoryCharacters: 6000 },
    },
    {
      requireMembership: async () => {
        authorized = true;
      },
      findConversation: async () => ({
        id: conversationId,
        knowledgeBaseId,
        title: "Pricing",
      }),
      findMessages: async () => [
        {
          id: "m2",
          role: "ASSISTANT",
          content: "NEXO offers Basic, Pro and Enterprise plans.",
        },
        { id: "m1", role: "USER", content: "Explain NEXO's pricing plans." },
        { id: "m3", role: "SYSTEM", content: "ignored" },
      ],
    },
  );

  assert.equal(authorized, true);
  assert.equal(context?.knowledgeBaseId, knowledgeBaseId);
  assert.deepEqual(context?.messages, history);
  assert.equal(context?.truncated, false);
});

test("excludes the current message and enforces message and character limits", async () => {
  const context = await loadConversationHistory(
    {
      organizationId,
      userId,
      conversationId,
      excludeMessageId: "current",
      config: { maxHistoryMessages: 2, maxHistoryCharacters: 100 },
    },
    {
      requireMembership: async () => undefined,
      findConversation: async () => ({
        id: conversationId,
        knowledgeBaseId,
        title: "Pricing",
      }),
      findMessages: async ({ excludeMessageId, limit }) => {
        assert.equal(excludeMessageId, "current");
        assert.equal(limit, 2);
        return [
          {
            id: "m2",
            role: "ASSISTANT",
            content: "NEXO offers Basic, Pro and Enterprise plans with annual billing.",
          },
          { id: "m1", role: "USER", content: "Explain NEXO's pricing plans in detail." },
          { id: "m0", role: "USER", content: "Hello there" },
        ].slice(0, limit);
      },
    },
  );

  assert.deepEqual(context?.messages, [
    {
      role: "assistant",
      content: "NEXO offers Basic, Pro and Enterprise plans with annual billing.",
    },
  ]);
  assert.equal(context?.truncated, true);
  assert.equal(context?.totalMessages, 2);
});

test("returns null when the conversation is not authorized", async () => {
  const context = await loadConversationHistory(
    { organizationId, userId, conversationId },
    {
      requireMembership: async () => undefined,
      findConversation: async () => null,
      findMessages: async () => [],
    },
  );

  assert.equal(context, null);
});

test("contextualizes a follow-up with a standalone query and resolved references", async () => {
  let prompt = "";
  const result = await contextualizeQuery(
    {
      query: "What about the enterprise one?",
      history,
    },
    {
      client: {
        generate: async (params) => {
          prompt = params.userPrompt;
          return JSON.stringify({
            rewrittenQuery: "Explain the features and pricing of NEXO's enterprise plan.",
            standaloneQuery: "Explain the features and pricing of NEXO's enterprise plan.",
            isFollowUp: true,
            resolvedReferences: ["the enterprise one", "invented product"],
            clarificationNeeded: false,
            additionalQueries: ["NEXO enterprise plan features"],
            queryType: "follow_up",
            requiresRewriting: true,
          });
        },
      },
    },
  );

  assert.match(prompt, /Explain NEXO's pricing plans/);
  assert.equal(result.originalQuery, "What about the enterprise one?");
  assert.equal(result.standaloneQuery, result.rewrittenQuery);
  assert.equal(result.isFollowUp, true);
  assert.deepEqual(result.resolvedReferences, ["the enterprise one"]);
  assert.equal(result.clarificationNeeded, false);
  assert.equal(result.contextMessageCount, 2);
});

test("falls back safely when contextualization output is malformed", async () => {
  const result = await contextualizeQuery(
    { query: "What about the enterprise one?", history },
    { client: { generate: async () => "not json" } },
  );

  assert.equal(result.originalQuery, result.standaloneQuery);
  assert.equal(result.usedFallback, true);
  assert.equal(result.diagnostics.fallbackReason, "INVALID_JSON");
});

test("does not call Gemini for a standalone query", async () => {
  let calls = 0;
  const result = await contextualizeQuery(
    {
      query: "How does NEXO keep documents separate?",
      history,
    },
    {
      client: {
        generate: async () => {
          calls += 1;
          return "{}";
        },
      },
    },
  );

  assert.equal(calls, 0);
  assert.equal(result.standaloneQuery, result.originalQuery);
  assert.equal(result.isFollowUp, false);
  assert.equal(result.contextMessageCount, 2);
});
