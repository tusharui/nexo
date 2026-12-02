import "dotenv/config";
import assert from "node:assert/strict";
import { test } from "node:test";
import { EmbeddingError } from "@/lib/embeddings/errors";
import { embedQuery, embedTexts } from "@/lib/embeddings/gemini";
import { resolveEmbeddingConfig } from "@/lib/embeddings/config";

function vector(length: number, value = 1): number[] {
  return Array.from({ length }, () => value);
}

function mockEmbedContent(
  responder: (contents: string[]) => Promise<{ embeddings?: Array<{ values?: number[] }> }>,
) {
  const calls: string[][] = [];
  const embedContent = async (params: { contents: string[] }) => {
    calls.push([...params.contents]);
    return responder(params.contents);
  };
  return { embedContent, calls };
}

function expectCode(code: string) {
  return (error: unknown): boolean =>
    error instanceof EmbeddingError && error.code === code;
}

test("generates one normalized embedding", async () => {
  const { embedContent, calls } = mockEmbedContent(async (contents) => ({
    embeddings: contents.map(() => ({ values: vector(768, 2) })),
  }));

  const results = await embedTexts({
    texts: ["hello"],
    taskType: "RETRIEVAL_DOCUMENT",
    embedContent,
  });

  assert.equal(calls.length, 1);
  assert.equal(results.length, 1);
  assert.equal(results[0]?.status, "SUCCESS");
  assert.equal(results[0]?.vector.length, 768);
  const norm = Math.sqrt(
    results[0]!.vector.reduce((sum, value) => sum + value * value, 0),
  );
  assert.ok(Math.abs(norm - 1) < 1e-10);
});

test("preserves input order across batches", async () => {
  const { embedContent, calls } = mockEmbedContent(async (contents) => ({
    embeddings: contents.map((text) => ({
      values: vector(128, text.length),
    })),
  }));

  const texts = ["a", "b", "c", "d", "e"];
  const results = await embedTexts({
    texts,
    taskType: "RETRIEVAL_DOCUMENT",
    config: { batchSize: 2, dimensions: 128 },
    embedContent,
  });

  assert.equal(calls.length, 3);
  assert.deepEqual(calls.map((call) => call.length), [2, 2, 1]);
  assert.deepEqual(
    results.map((result) => result.index),
    [0, 1, 2, 3, 4],
  );
});

test("passes model, task type and dimensions to Gemini", async () => {
  const seen: Array<{ model: string; taskType: string; dimensions: number }> = [];
  const embedContent = async (params: {
    model: string;
    contents: string[];
    config: { taskType: string; outputDimensionality: number };
  }) => {
    seen.push({
      model: params.model,
      taskType: params.config.taskType,
      dimensions: params.config.outputDimensionality,
    });
    return { embeddings: params.contents.map(() => ({ values: vector(params.config.outputDimensionality) })) };
  };

  await embedTexts({
    texts: ["document"],
    taskType: "RETRIEVAL_DOCUMENT",
    config: { model: "gemini-embedding-001", dimensions: 1536 },
    embedContent,
  });

  assert.equal(seen[0]?.model, "gemini-embedding-001");
  assert.equal(seen[0]?.taskType, "RETRIEVAL_DOCUMENT");
  assert.equal(seen[0]?.dimensions, 1536);
});

test("rejects vectors with the wrong dimensions", async () => {
  const { embedContent } = mockEmbedContent(async (contents) => ({
    embeddings: contents.map(() => ({ values: vector(127) })),
  }));

  const results = await embedTexts({
    texts: ["document"],
    taskType: "RETRIEVAL_DOCUMENT",
    config: { dimensions: 128 },
    embedContent,
  });

  assert.equal(results[0]?.status, "FAILED");
  assert.match(results[0]?.error ?? "", /dimensions/i);
});

test("rejects non-finite vector values", async () => {
  const badVector = Array.from({ length: 128 }, () => 1);
  badVector[1] = Number.NaN;
  badVector[2] = Infinity;
  const { embedContent } = mockEmbedContent(async (contents) => ({
    embeddings: contents.map(() => ({ values: badVector })),
  }));

  const results = await embedTexts({
    texts: ["document"],
    taskType: "RETRIEVAL_DOCUMENT",
    config: { dimensions: 128 },
    embedContent,
  });

  assert.equal(results[0]?.status, "FAILED");
  assert.match(results[0]?.error ?? "", /non-finite/i);
});

test("rejects empty embedding input", async () => {
  const { embedContent } = mockEmbedContent(async () => ({ embeddings: [] }));
  await assert.rejects(
    () =>
      embedTexts({
        texts: [],
        taskType: "RETRIEVAL_DOCUMENT",
        embedContent,
      }),
    expectCode("EMPTY_INPUT"),
  );
});

test("rejects empty strings before calling Gemini", async () => {
  let calls = 0;
  const embedContent = async () => {
    calls += 1;
    return { embeddings: [{ values: vector(128) }] };
  };

  await assert.rejects(
    () =>
      embedTexts({
        texts: ["valid", ""],
        taskType: "RETRIEVAL_DOCUMENT",
        config: { dimensions: 128 },
        embedContent,
      }),
    expectCode("EMPTY_TEXT"),
  );
  assert.equal(calls, 0);
});

test("marks all inputs failed when Gemini returns too few embeddings", async () => {
  const { embedContent } = mockEmbedContent(async () => ({
    embeddings: [],
  }));

  const results = await embedTexts({
    texts: ["a", "b"],
    taskType: "RETRIEVAL_DOCUMENT",
    config: { dimensions: 128 },
    embedContent,
  });

  assert.equal(results.length, 2);
  assert.ok(results.every((result) => result.status === "FAILED"));
});

test("retries rate-limited requests with backoff", async () => {
  let attempts = 0;
  const embedContent = async (params: { contents: string[] }) => {
    attempts += 1;
    if (attempts < 3) {
      const error = new Error("rate limited");
      (error as { status?: number }).status = 429;
      throw error;
    }
    return { embeddings: params.contents.map(() => ({ values: vector(128) })) };
  };

  const results = await embedTexts({
    texts: ["document"],
    taskType: "RETRIEVAL_DOCUMENT",
    config: { dimensions: 128, maxRetries: 3, retryDelayMs: 1 },
    embedContent,
  });

  assert.equal(attempts, 3);
  assert.equal(results[0]?.status, "SUCCESS");
});

test("does not retry permanent API errors", async () => {
  let attempts = 0;
  const embedContent = async () => {
    attempts += 1;
    const error = new Error("invalid api key");
    (error as { status?: number }).status = 401;
    throw error;
  };

  const results = await embedTexts({
    texts: ["document"],
    taskType: "RETRIEVAL_DOCUMENT",
    config: { dimensions: 128, maxRetries: 3, retryDelayMs: 1 },
    embedContent,
  });

  assert.equal(attempts, 1);
  assert.equal(results[0]?.status, "FAILED");
  assert.match(results[0]?.error ?? "", /invalid api key/i);
});

test("handles partial batch failures without dropping successful batches", async () => {
  let batchNumber = 0;
  const embedContent = async (params: { contents: string[] }) => {
    batchNumber += 1;
    if (batchNumber === 2) {
      const error = new Error("temporary server error");
      (error as { status?: number }).status = 503;
      throw error;
    }
    return { embeddings: params.contents.map(() => ({ values: vector(128) })) };
  };

  const results = await embedTexts({
    texts: ["a", "b", "c", "d"],
    taskType: "RETRIEVAL_DOCUMENT",
    config: { batchSize: 2, dimensions: 128, maxRetries: 0, retryDelayMs: 1 },
    embedContent,
  });

  assert.equal(results.length, 4);
  assert.equal(results[0]?.status, "SUCCESS");
  assert.equal(results[1]?.status, "SUCCESS");
  assert.equal(results[2]?.status, "FAILED");
  assert.equal(results[3]?.status, "FAILED");
});

test("normalizes non-default dimensions", async () => {
  const nonDefault = Array.from({ length: 128 }, () => 0);
  nonDefault[0] = 3;
  nonDefault[1] = 4;
  const { embedContent } = mockEmbedContent(async (contents) => ({
    embeddings: contents.map(() => ({ values: nonDefault })),
  }));

  const results = await embedTexts({
    texts: ["document"],
    taskType: "RETRIEVAL_DOCUMENT",
    config: { dimensions: 128 },
    embedContent,
  });

  assert.equal(results[0]?.vector.length, 128);
  assert.ok(Math.abs((results[0]?.vector[0] ?? 0) - 0.6) < 1e-10);
  assert.ok(Math.abs((results[0]?.vector[1] ?? 0) - 0.8) < 1e-10);
});

test("embedQuery uses retrieval query task type", async () => {
  const seen: string[] = [];
  const embedContent = async (params: { config: { taskType: string } }) => {
    seen.push(params.config.taskType);
    return { embeddings: [{ values: vector(128) }] };
  };

  const result = await embedQuery("question", {
    config: { dimensions: 128 },
    embedContent,
  });

  assert.equal(result.status, "SUCCESS");
  assert.deepEqual(seen, ["RETRIEVAL_QUERY"]);
});

test("default dimensions are 768", () => {
  const config = resolveEmbeddingConfig();
  assert.equal(config.model, "gemini-embedding-001");
  assert.equal(config.dimensions, 768);
  assert.equal(config.batchSize, 100);
});
