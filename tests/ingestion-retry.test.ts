import "dotenv/config";
import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyError } from "@/lib/ingestion/errors";
import {
  backoffDelayMs,
  providerRetryDelayMs,
  withExponentialBackoff,
} from "@/lib/ingestion/retry";

test("backoff grows exponentially and respects the maximum", () => {
  const first = backoffDelayMs(1, 100, 1000);
  const second = backoffDelayMs(2, 100, 1000);
  assert.ok(first >= 75 && first <= 125);
  assert.ok(second >= 150 && second <= 250);
  assert.equal(backoffDelayMs(10, 100, 1000), 1000);
});

test("honors provider retry headers", () => {
  const error = {
    response: { headers: { get: (name: string) => (name === "retry-after" ? "2" : null) } },
  };
  assert.equal(providerRetryDelayMs(error, 1_000_000), 2000);

  const milliseconds = {
    headers: { get: (name: string) => (name === "retry-after-ms" ? "750" : null) },
  };
  assert.equal(providerRetryDelayMs(milliseconds), 750);
});

test("retries transient failures up to the limit and stops permanently", async () => {
  let attempts = 0;
  const delays: number[] = [];
  const result = await withExponentialBackoff(
    async () => {
      attempts += 1;
      if (attempts < 3) throw new Error("429 rate limit");
      return "ok";
    },
    {
      maxAttempts: 4,
      baseDelayMs: 10,
      maxDelayMs: 50,
      sleep: async (ms) => {
        delays.push(ms);
      },
    },
  );
  assert.equal(result, "ok");
  assert.equal(attempts, 3);
  assert.equal(delays.length, 2);

  await assert.rejects(
    () =>
      withExponentialBackoff(
        async () => {
          throw new Error("unsupported file type");
        },
        {
          maxAttempts: 5,
          baseDelayMs: 1,
          maxDelayMs: 10,
          retryIf: (error) => classifyError(error).retryable,
          sleep: async () => undefined,
        },
      ),
    /unsupported file type/,
  );
});

test("does not retry when the predicate rejects the error", async () => {
  let calls = 0;
  await assert.rejects(
    () =>
      withExponentialBackoff(
        async () => {
          calls += 1;
          throw new Error("boom");
        },
        {
          maxAttempts: 5,
          baseDelayMs: 1,
          maxDelayMs: 10,
          retryIf: () => false,
          sleep: async () => undefined,
        },
      ),
    /boom/,
  );
  assert.equal(calls, 1);
});

test("classifies provider failures correctly", () => {
  assert.equal(classifyError({ code: "RATE_LIMITED", message: "429" }).retryable, true);
  assert.equal(classifyError({ code: "TIMEOUT", message: "timeout" }).retryable, true);
  assert.equal(
    classifyError({ code: "BLOB_FETCH_FAILED", message: "network error" }).retryable,
    true,
  );
  assert.equal(
    classifyError({ code: "UNSUPPORTED_FORMAT", message: "bad file" }).retryable,
    false,
  );
  assert.equal(
    classifyError({ code: "EMPTY_FILE", message: "file is empty" }).retryable,
    false,
  );
  assert.equal(classifyError({ status: 500, message: "server error" }).retryable, true);
  assert.equal(classifyError({ status: 400, message: "bad request" }).retryable, false);
});
