import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyQuery, needsQueryRewriting } from "@/lib/query-rewriting/classifier";
import { QueryRewriteError } from "@/lib/query-rewriting/errors";
import { dedupeQueries, isNearDuplicateQuery } from "@/lib/query-rewriting/expansion";
import {
  validateAdditionalQuery,
  validateRewrittenQuery,
} from "@/lib/query-rewriting/schema";
import { rewriteQuery } from "@/lib/query-rewriting/service";

const history = [
  { role: "user" as const, content: "Explain NEXO's pricing plans." },
  {
    role: "assistant" as const,
    content: "NEXO offers Basic, Pro and Enterprise plans.",
  },
];

test("classifies clear standalone questions without rewriting", () => {
  const result = classifyQuery("How does NEXO keep documents from different teams separate?");
  assert.equal(result.queryType, "standalone");
  assert.equal(result.requiresRewriting, false);
  assert.equal(result.shouldExpand, false);
  assert.equal(needsQueryRewriting("How does NEXO keep documents separate?"), false);
});

test("classifies contextual follow-ups and pronoun references", () => {
  const followUp = classifyQuery("What about the enterprise one?", history);
  assert.equal(followUp.queryType, "follow_up");
  assert.equal(followUp.requiresRewriting, true);

  const pronoun = classifyQuery("How does it work?", history);
  assert.equal(pronoun.queryType, "follow_up");
  assert.equal(pronoun.requiresRewriting, true);
});

test("does not rewrite unresolved pronouns without conversation context", () => {
  const result = classifyQuery("How does it work?");
  assert.equal(result.requiresRewriting, false);
});

test("classifies keyword, identifier and error-code lookups", () => {
  assert.equal(classifyQuery("What does ERR_QDRANT_TIMEOUT mean?").queryType, "keyword_lookup");
  assert.equal(classifyQuery('Find the passage about "websearch_to_tsquery".').queryType, "keyword_lookup");
  assert.equal(classifyQuery("Where is /api/blob/upload implemented?").queryType, "keyword_lookup");
  assert.equal(
    needsQueryRewriting("What does deleteDocumentIndex do?"),
    false,
  );
});

test("classifies comparisons, multi-part and clarification requests", () => {
  const comparison = classifyQuery("Compare the enterprise plan vs the basic plan");
  assert.equal(comparison.queryType, "comparison");
  assert.equal(comparison.requiresRewriting, false);
  assert.equal(comparison.shouldExpand, true);

  const multiPart = classifyQuery(
    "How does document deletion work? What happens if a deletion job fails?",
  );
  assert.equal(multiPart.queryType, "multi_part");
  assert.equal(multiPart.shouldExpand, true);

  const clarification = classifyQuery("Can you clarify what you mean?", history);
  assert.equal(clarification.queryType, "clarification");
  assert.equal(clarification.requiresRewriting, true);
});

test("classifies underspecified questions as ambiguous only with context", () => {
  const withoutContext = classifyQuery("What about that?");
  assert.equal(withoutContext.queryType, "ambiguous");
  assert.equal(withoutContext.requiresRewriting, false);

  const withContext = classifyQuery("What about that?", history);
  assert.equal(withContext.queryType, "follow_up");
  assert.equal(withContext.requiresRewriting, true);
});

test("skips the Gemini call for standalone questions", async () => {
  let calls = 0;
  const result = await rewriteQuery(
    { query: "How does NEXO keep documents from different teams separate?" },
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
  assert.equal(result.rewrittenQuery, result.originalQuery);
  assert.deepEqual(result.searchQueries, [result.originalQuery]);
  assert.equal(result.diagnostics.skipped, true);
});

test("rewrites follow-ups using conversation context and preserves the original", async () => {
  const query = "What about the enterprise one?";
  let receivedPrompt = "";
  const result = await rewriteQuery(
    { query, history },
    {
      client: {
        generate: async (params) => {
          receivedPrompt = params.userPrompt;
          return JSON.stringify({
            originalQuery: query,
            rewrittenQuery: "Explain the features and pricing of NEXO's enterprise plan.",
            additionalQueries: [
              "NEXO enterprise plan features",
              "NEXO enterprise plan pricing",
            ],
            queryType: "follow_up",
            requiresRewriting: true,
          });
        },
      },
    },
  );

  assert.match(receivedPrompt, /Explain NEXO's pricing plans/);
  assert.equal(result.originalQuery, query);
  assert.equal(
    result.rewrittenQuery,
    "Explain the features and pricing of NEXO's enterprise plan.",
  );
  assert.equal(result.additionalQueries.length, 2);
  assert.equal(result.searchQueries[0], result.rewrittenQuery);
  assert.equal(result.usedFallback, false);
  assert.ok(result.diagnostics.durationMs >= 0);
  assert.ok(result.diagnostics.usage.totalTokens > 0);
  assert.ok(result.diagnostics.usage.estimatedCostUsd >= 0);
});

test("falls back to the original query for malformed and invalid model output", async () => {
  const query = "What about the enterprise one?";
  const malformed = await rewriteQuery(
    { query, history },
    { client: { generate: async () => "not json" } },
  );
  assert.equal(malformed.rewrittenQuery, query);
  assert.equal(malformed.usedFallback, true);
  assert.equal(malformed.diagnostics.fallbackReason, "INVALID_JSON");
  assert.deepEqual(malformed.searchQueries, [query]);

  const missingToken = await rewriteQuery(
    { query: "How does it handle NEXO?", history },
    {
      client: {
        generate: async () =>
          JSON.stringify({
            rewrittenQuery: "How does the system handle the platform?",
            additionalQueries: [],
            queryType: "follow_up",
            requiresRewriting: true,
          }),
      },
      config: { enabled: true },
    },
  );
  assert.equal(missingToken.rewrittenQuery, "How does it handle NEXO?");
  assert.equal(missingToken.usedFallback, true);
});

test("falls back without failing on Gemini timeouts and rate limits", async () => {
  const query = "What about the enterprise one?";
  const timeout = await rewriteQuery(
    { query, history },
    {
      client: {
        generate: async () => {
          throw new QueryRewriteError("TIMEOUT", "timed out", true);
        },
      },
    },
  );
  assert.equal(timeout.usedFallback, true);
  assert.equal(timeout.rewrittenQuery, query);
  assert.equal(timeout.diagnostics.fallbackReason, "TIMEOUT");

  const rateLimited = await rewriteQuery(
    { query, history },
    {
      client: {
        generate: async () => {
          throw new QueryRewriteError("RATE_LIMITED", "rate limited", true);
        },
      },
    },
  );
  assert.equal(rateLimited.usedFallback, true);
  assert.equal(rateLimited.rewrittenQuery, query);
});

test("rejects empty and overly long queries", async () => {
  await assert.rejects(
    () => rewriteQuery({ query: "   " }),
    (error: unknown) => error instanceof QueryRewriteError && error.code === "INVALID_QUERY",
  );
  await assert.rejects(
    () =>
      rewriteQuery(
        { query: "How does it work?", history, config: { maxQueryLength: 5 } },
      ),
    (error: unknown) => error instanceof QueryRewriteError && error.code === "QUERY_TOO_LONG",
  );
});

test("drops unsupported identifiers and near-duplicate additional queries", async () => {
  const query = "What about the enterprise one?";
  const result = await rewriteQuery(
    { query, history },
    {
      client: {
        generate: async () =>
          JSON.stringify({
            rewrittenQuery: "Explain the features and pricing of NEXO's enterprise plan.",
            additionalQueries: [
              "Explain features and pricing of NEXO enterprise plan",
              "Enterprise plan billing and renewal details",
              "Resolve ERR_FAKE_CODE failures",
            ],
            queryType: "follow_up",
            requiresRewriting: true,
          }),
      },
    },
  );

  assert.deepEqual(result.additionalQueries, ["Enterprise plan billing and renewal details"]);
  assert.equal(result.searchQueries.length, 2);
});

test("deduplicates and detects near-duplicate queries", () => {
  assert.equal(
    isNearDuplicateQuery("How does document deletion work?", "document deletion process"),
    false,
  );
  assert.equal(
    isNearDuplicateQuery(
      "removing document chunks from qdrant",
      "removing document chunks from qdrant",
    ),
    true,
  );
  assert.deepEqual(
    dedupeQueries([
      "Document deletion workflow",
      "document deletion workflow",
      "Removing document chunks from Qdrant",
      "removing document chunks from qdrant",
    ]),
    ["Document deletion workflow", "Removing document chunks from Qdrant"],
  );
});

test("validates preservation of identifiers, numbers and product names", () => {
  const valid = validateRewrittenQuery({
    rewrittenQuery: "Explain how NEXO handles ERR_QDRANT_TIMEOUT on 2026-12-03.",
    originalQuery: "How does it handle ERR_QDRANT_TIMEOUT on 2026-12-03?",
    historyText: "USER: Explain NEXO",
    maxQueryLength: 1000,
  });
  assert.match(valid, /ERR_QDRANT_TIMEOUT/);

  assert.throws(
    () =>
      validateRewrittenQuery({
        rewrittenQuery: "Explain how the system handles the timeout.",
        originalQuery: "How does it handle ERR_QDRANT_TIMEOUT?",
        historyText: "",
        maxQueryLength: 1000,
      }),
    (error: unknown) => error instanceof QueryRewriteError && error.code === "INVALID_OUTPUT",
  );

  assert.equal(
    validateAdditionalQuery({
      query: "Resolve ERR_FAKE_CODE failures",
      originalQuery: "How does deletion work?",
      rewrittenQuery: "How does document deletion work?",
      historyText: "",
      maxQueryLength: 1000,
    }),
    null,
  );
});
