import "dotenv/config";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { IngestionConfig } from "@/lib/ingestion/config";
import { processDocumentIngestion, type IngestionServiceDeps } from "@/lib/ingestion/service";
import type {
  IngestionDocument,
  IngestionResult,
  StageResult,
} from "@/lib/ingestion/types";
import { withExponentialBackoff } from "@/lib/ingestion/retry";

const documentId = "22222222-2222-4222-8222-222222222222";

const config: IngestionConfig = {
  NEXO_INGESTION_MAX_ATTEMPTS: 5,
  NEXO_INGESTION_BASE_DELAY_MS: 10,
  NEXO_INGESTION_MAX_DELAY_MS: 50,
  NEXO_INGESTION_STAGE_RETRIES: 2,
  NEXO_INGESTION_STAGE_BASE_DELAY_MS: 1,
  NEXO_INGESTION_CONCURRENCY: 2,
  NEXO_INGESTION_OUTBOX_BATCH: 20,
  NEXO_INGESTION_STALE_MS: 900000,
  NEXO_INGESTION_TIMEOUT: "15m",
};

const completed: StageResult = { outcome: "completed" };

type HarnessDocument = IngestionDocument & {
  failureReason: string | null;
  durationMs: number | null;
};

interface Harness {
  deps: IngestionServiceDeps;
  doc: HarnessDocument;
  calls: Record<string, number>;
  logs: Array<{ event: string; [key: string]: unknown }>;
  cleanupCalls: number;
  stageResults: Record<string, StageResult | Error>;
  finalizeResult: boolean;
  duplicateId: string | null;
  verify: boolean;
  deletionDuringRun: boolean;
}

function harness(): Harness {
  const doc: HarnessDocument = {
    id: documentId,
    jobId: null,
    organizationId: "33333333-3333-4333-8333-333333333333",
    knowledgeBaseId: "44444444-4444-4444-8444-444444444444",
    uploadedBy: "user_1",
    status: "UPLOADED",
    storageKey: "organizations/org/documents/file.txt",
    storageUrl: "https://blob.example/file.txt",
    contentHash: null,
    attemptCount: 0,
    retryCount: 0,
    totalChunks: 0,
    indexedChunks: 0,
    failureReason: null,
    durationMs: null,
  };

  const state: Harness = {
    doc,
    calls: {},
    logs: [],
    cleanupCalls: 0,
    stageResults: {},
    finalizeResult: true,
    duplicateId: null,
    verify: true,
    deletionDuringRun: false,
    deps: {} as IngestionServiceDeps,
  };

  const count = (name: string) => {
    state.calls[name] = (state.calls[name] ?? 0) + 1;
  };

  const stage = (name: string) => async () => {
    count(name);
    const configured = state.stageResults[name] ?? completed;
    if (configured instanceof Error) throw configured;
    return configured;
  };

  state.deps = {
    load: async () => {
      if (state.deletionDuringRun && state.calls.begin === 1) {
        return { ...state.doc, status: "DELETING" };
      }
      return { ...state.doc };
    },
    begin: async (id, jobId, expectedAttemptCount) => {
      count("begin");
      if (state.doc.status === "DELETING" || state.doc.status === "DELETED") {
        return { outcome: "cancelled", documentId: id };
      }
      if (expectedAttemptCount !== null && state.doc.attemptCount !== expectedAttemptCount) {
        return { outcome: "conflict", documentId: id };
      }
      state.doc.status = "PROCESSING";
      state.doc.jobId = jobId;
      state.doc.attemptCount += 1;
      return { outcome: "claimed", document: { ...state.doc } };
    },
    finalize: async (input) => {
      count("finalize");
      if (!state.finalizeResult || state.doc.status === "DELETING") return false;
      state.doc.status = input.status as typeof state.doc.status;
      state.doc.failureReason = input.failureReason ?? null;
      state.doc.retryCount = input.retryCount ?? state.doc.retryCount;
      state.doc.totalChunks = input.chunkCount ?? state.doc.totalChunks;
      state.doc.indexedChunks = input.vectorCount ?? state.doc.indexedChunks;
      state.doc.durationMs = input.durationMs ?? null;
      return true;
    },
    setHash: async (id, _attemptCount, hash) => {
      count("setHash");
      state.doc.contentHash = hash;
      return state.doc.status !== "DELETING";
    },
    findDuplicate: async () => {
      count("findDuplicate");
      return state.duplicateId;
    },
    record: async () => {
      count("record");
    },
    stages: {
      extract: stage("extract"),
      chunk: stage("chunk"),
      embed: stage("embed"),
      index: stage("index"),
    },
    readBlob: async () => {
      count("readBlob");
      return new Uint8Array([1, 2, 3]);
    },
    getChunkIds: async () => ["chunk-1"],
    hash: () => "hash-123",
    verifyVectors: async () => {
      count("verify");
      return state.verify;
    },
    cleanupVectors: async () => {
      state.cleanupCalls += 1;
    },
    retry: withExponentialBackoff,
    config,
    log: (fields) => {
      state.logs.push({ ...fields });
    },
    now: () => 1_000_000,
    sleep: async () => undefined,
  };

  return state;
}

const transientRateLimit: StageResult = {
  outcome: "failed",
  error: { code: "RATE_LIMITED", message: "429 rate limit", retryable: true },
};

test("uploads return immediately and the worker completes indexing", async () => {
  const h = harness();
  h.stageResults.chunk = { outcome: "completed", chunks: 3 };
  h.stageResults.index = { outcome: "completed", vectors: 3 };

  const result: IngestionResult = await processDocumentIngestion(documentId, {}, h.deps);

  assert.equal(result.outcome, "completed");
  assert.equal(h.doc.status, "COMPLETED");
  assert.equal(h.doc.totalChunks, 3);
  assert.equal(h.doc.indexedChunks, 3);
  assert.equal(h.doc.contentHash, "hash-123");
  assert.deepEqual(
    ["extract", "chunk", "embed", "index"].map((name) => h.calls[name]),
    [1, 1, 1, 1],
  );
  assert.equal(h.calls.verify, 1);
  assert.equal(h.cleanupCalls, 0);
});

test("Gemini rate limits schedule a retry instead of a permanent failure", async () => {
  const h = harness();
  h.stageResults.embed = transientRateLimit;

  const result = await processDocumentIngestion(documentId, {}, h.deps);

  assert.equal(result.outcome, "retry_scheduled");
  assert.equal(h.doc.status, "QUEUED");
  assert.equal(h.doc.retryCount, 1);
  assert.equal(h.calls.embed, config.NEXO_INGESTION_STAGE_RETRIES + 1);
  assert.equal(h.calls.index, undefined);
  assert.equal(h.cleanupCalls, 0);
  assert.ok(h.logs.some((log) => log.event === "ingestion.retry_scheduled"));
});

test("Gemini timeouts and Qdrant connection failures are retried", async () => {
  const timeout = harness();
  timeout.stageResults.embed = {
    outcome: "failed",
    error: { code: "TIMEOUT", message: "Gemini timed out", retryable: true },
  };
  const timeoutResult = await processDocumentIngestion(documentId, {}, timeout.deps);
  assert.equal(timeoutResult.outcome, "retry_scheduled");
  assert.equal(timeout.calls.embed, config.NEXO_INGESTION_STAGE_RETRIES + 1);

  const connection = harness();
  connection.stageResults.index = new Error("Qdrant connection failed");
  const connectionResult = await processDocumentIngestion(documentId, {}, connection.deps);
  assert.equal(connectionResult.outcome, "retry_scheduled");
  assert.equal(connection.calls.index, config.NEXO_INGESTION_STAGE_RETRIES + 1);
});

test("a stale attempt cannot overwrite a newer worker state", async () => {
  const h = harness();
  h.doc.attemptCount = 3;
  const result = await processDocumentIngestion(
    documentId,
    { attempt: 1 },
    {
      ...h.deps,
      begin: async () => ({ outcome: "conflict", documentId }),
    },
  );
  assert.equal(result.outcome, "skipped");
  assert.equal(h.calls.extract, undefined);
  assert.equal(h.calls.finalize, undefined);
});

test("retry exhaustion records a permanent failure and clears partial vectors", async () => {
  const h = harness();
  h.doc.attemptCount = 4;
  h.doc.retryCount = 4;
  h.stageResults.index = transientRateLimit;

  const result = await processDocumentIngestion(documentId, { attempt: 5 }, h.deps);

  assert.equal(result.outcome, "failed");
  assert.equal(h.doc.status, "FAILED");
  assert.equal(h.doc.retryCount, 4);
  assert.equal(h.cleanupCalls, 1);
});

test("duplicate event execution is idempotent", async () => {
  const h = harness();
  const first = await processDocumentIngestion(documentId, {}, h.deps);
  assert.equal(first.outcome, "completed");
  const callsAfterFirst = { ...h.calls };

  const second = await processDocumentIngestion(documentId, {}, h.deps);
  assert.equal(second.outcome, "skipped");
  assert.equal(h.calls.extract, callsAfterFirst.extract);
  assert.equal(h.calls.index, callsAfterFirst.index);
});

test("identical content keeps separate documents isolated", async () => {
  const h = harness();
  h.duplicateId = "99999999-9999-4999-8999-999999999999";

  const result = await processDocumentIngestion(documentId, {}, h.deps);

  assert.equal(result.outcome, "completed");
  assert.ok(h.logs.some((log) => log.event === "ingestion.duplicate_detected"));
});

test("partial vector indexing is retried rather than completed", async () => {
  const h = harness();
  h.stageResults.index = {
    outcome: "failed",
    error: { code: "BATCH_FAILED", message: "partial upsert", retryable: true },
  };
  const result = await processDocumentIngestion(documentId, {}, h.deps);
  assert.equal(result.outcome, "retry_scheduled");
  assert.notEqual(h.doc.status, "COMPLETED");
});

test("a PostgreSQL update failure cancels the attempt and cleans vectors", async () => {
  const h = harness();
  h.finalizeResult = false;
  const result = await processDocumentIngestion(documentId, {}, h.deps);
  assert.equal(result.outcome, "cancelled");
  assert.equal(h.cleanupCalls, 1);
});

test("deletion during processing prevents vector recreation", async () => {
  const h = harness();
  h.deletionDuringRun = true;
  const result = await processDocumentIngestion(documentId, {}, h.deps);
  assert.equal(result.outcome, "cancelled");
  assert.equal(h.calls.extract, undefined);
  assert.equal(h.cleanupCalls, 1);
});

test("an interrupted workflow resumes on the next attempt", async () => {
  const h = harness();
  h.doc.status = "PROCESSING";
  h.doc.attemptCount = 1;
  h.stageResults.extract = { outcome: "skipped", reason: "already_done" };
  h.stageResults.chunk = { outcome: "skipped", reason: "already_done" };
  h.stageResults.embed = { outcome: "skipped", reason: "already_done" };
  h.stageResults.index = { outcome: "skipped", reason: "already_indexed" };

  const result = await processDocumentIngestion(documentId, { attempt: 2 }, h.deps);

  assert.equal(result.outcome, "completed");
  assert.equal(h.doc.status, "COMPLETED");
  assert.equal(h.calls.extract, 1);
});

test("reindexing a completed document is explicit", async () => {
  const h = harness();
  h.doc.status = "COMPLETED";
  const skipped = await processDocumentIngestion(documentId, {}, h.deps);
  assert.equal(skipped.outcome, "skipped");

  const retried = await processDocumentIngestion(documentId, { force: true }, h.deps);
  assert.equal(retried.outcome, "completed");
});

test("verification failure is retryable", async () => {
  const h = harness();
  h.verify = false;
  const result = await processDocumentIngestion(documentId, {}, h.deps);
  assert.equal(result.outcome, "retry_scheduled");
  assert.equal(h.doc.status, "QUEUED");
});
