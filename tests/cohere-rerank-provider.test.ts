import assert from "node:assert/strict";
import { test } from "node:test";
import { createCohereRerankProvider } from "@/lib/reranking/cohere";
import { RerankError } from "@/lib/reranking/errors";
import type { RerankProviderRequest } from "@/lib/reranking/types";

function request(overrides: Partial<RerankProviderRequest> = {}): RerankProviderRequest {
  return {
    model: "rerank-v4.0-fast",
    query: "document deletion",
    documents: ["alpha", "beta"],
    topN: 2,
    maxTokensPerDocument: 512,
    timeoutMs: 1000,
    baseUrl: "https://api.example.test",
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("calls the Cohere rerank endpoint with only query and document content", async () => {
  let url = "";
  let init: RequestInit | undefined;
  const fetchImpl: typeof fetch = async (input, requestInit) => {
    url = String(input);
    init = requestInit;
    return jsonResponse({
      results: [
        { index: 1, relevance_score: 0.92 },
        { index: 0, relevance_score: 0.14 },
      ],
      meta: { billed_units: { search_units: 1 } },
    });
  };
  const provider = createCohereRerankProvider({ apiKey: "test-key", fetchImpl });

  const response = await provider.rerank(request());

  assert.equal(url, "https://api.example.test/v2/rerank");
  assert.equal(init?.method, "POST");
  const headers = init?.headers as Record<string, string>;
  assert.equal(headers.Authorization, "Bearer test-key");
  assert.equal(headers["Content-Type"], "application/json");
  assert.equal(headers["X-Client-Name"], "nexo");
  assert.deepEqual(JSON.parse(String(init?.body)), {
    model: "rerank-v4.0-fast",
    query: "document deletion",
    documents: ["alpha", "beta"],
    top_n: 2,
    max_tokens_per_doc: 512,
  });
  assert.deepEqual(response.results, [
    { index: 1, relevanceScore: 0.92 },
    { index: 0, relevanceScore: 0.14 },
  ]);
  assert.deepEqual(response.usage, { searchUnits: 1 });
});

test("maps authentication failures without retrying", async () => {
  const provider = createCohereRerankProvider({
    apiKey: "bad-key",
    fetchImpl: async () => new Response("", { status: 401 }),
  });

  await assert.rejects(
    () => provider.rerank(request()),
    (error: unknown) =>
      error instanceof RerankError && error.code === "AUTH_FAILED" && error.retryable === false,
  );
});

test("maps rate limits and outages as retryable failures", async () => {
  const rateLimited = createCohereRerankProvider({
    apiKey: "test-key",
    fetchImpl: async () => new Response("", { status: 429 }),
  });
  const outage = createCohereRerankProvider({
    apiKey: "test-key",
    fetchImpl: async () => new Response("", { status: 503 }),
  });

  await assert.rejects(
    () => rateLimited.rerank(request()),
    (error: unknown) =>
      error instanceof RerankError && error.code === "RATE_LIMITED" && error.retryable === true,
  );
  await assert.rejects(
    () => outage.rerank(request()),
    (error: unknown) =>
      error instanceof RerankError &&
      error.code === "PROVIDER_UNAVAILABLE" &&
      error.retryable === true,
  );
});

test("maps invalid provider output and timeouts", async () => {
  const invalidJson = createCohereRerankProvider({
    apiKey: "test-key",
    fetchImpl: async () => new Response("not-json", { status: 200 }),
  });
  const timedOut = createCohereRerankProvider({
    apiKey: "test-key",
    fetchImpl: async () => {
      throw Object.assign(new Error("aborted"), { name: "AbortError" });
    },
  });

  await assert.rejects(
    () => invalidJson.rerank(request()),
    (error: unknown) =>
      error instanceof RerankError &&
      error.code === "INVALID_RESPONSE" &&
      error.retryable === false,
  );
  await assert.rejects(
    () => timedOut.rerank(request()),
    (error: unknown) =>
      error instanceof RerankError && error.code === "TIMEOUT" && error.retryable === true,
  );
});

test("requires an API key", () => {
  assert.throws(
    () => createCohereRerankProvider({ apiKey: "" }),
    (error: unknown) =>
      error instanceof RerankError && error.code === "CONFIGURATION_ERROR",
  );
});
