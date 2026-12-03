import "dotenv/config";
import assert from "node:assert/strict";
import { test } from "node:test";
import { mapProviderError, readUsage } from "@/lib/generation/client";
import { GenerationError } from "@/lib/generation/errors";
import { createGenerationProvider } from "@/lib/generation/provider";

test("builds the configured generation provider", () => {
  const provider = createGenerationProvider("gemini", { maxRetries: 1 });
  assert.equal(typeof provider.generate, "function");
  assert.equal(typeof provider.stream, "function");
  assert.throws(
    () => createGenerationProvider("unknown"),
    (error: unknown) => error instanceof GenerationError && !error.retryable,
  );
});

test("maps provider rate limits and timeouts as retryable", () => {
  const rateLimit = mapProviderError({ status: 429 });
  assert.equal(rateLimit.code, "RATE_LIMITED");
  assert.equal(rateLimit.retryable, true);

  const timeout = mapProviderError({ name: "AbortError" });
  assert.equal(timeout.code, "TIMEOUT");
  assert.equal(timeout.retryable, true);

  const unavailable = mapProviderError({ status: 503 });
  assert.equal(unavailable.retryable, true);
});

test("maps invalid requests as permanent failures", () => {
  const invalid = mapProviderError({ status: 400 });
  assert.equal(invalid.code, "INVALID_REQUEST");
  assert.equal(invalid.retryable, false);
});

test("tracks provider token usage without document content", () => {
  const usage = readUsage({
    usageMetadata: {
      promptTokenCount: 120,
      candidatesTokenCount: 30,
      totalTokenCount: 150,
    },
  });
  assert.deepEqual(usage, {
    promptTokens: 120,
    completionTokens: 30,
    totalTokens: 150,
  });
  assert.equal(readUsage({}), undefined);
});
