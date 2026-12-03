import "dotenv/config";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getDocumentProcessingStatus,
  requestDocumentIngestion,
  retryDocumentIngestion,
} from "@/lib/ingestion/api";
import { recoverIngestionWork } from "@/lib/ingestion/recovery";
import type { IngestionConfig } from "@/lib/ingestion/config";
import type { IngestionEventData, IngestionEventSender } from "@/lib/ingestion/outbox";
import type { IngestionDocument } from "@/lib/ingestion/types";
import { HttpError } from "@/lib/http";

const input = {
  organizationId: "55555555-5555-4555-8555-555555555555",
  knowledgeBaseId: "66666666-6666-4666-8666-666666666666",
  documentId: "77777777-7777-4777-8777-777777777777",
  userId: "user_1",
};

function fakeDocument(overrides: Partial<IngestionDocument> = {}): IngestionDocument {
  return {
    id: input.documentId,
    jobId: null,
    organizationId: input.organizationId,
    knowledgeBaseId: input.knowledgeBaseId,
    uploadedBy: input.userId,
    status: "UPLOADED",
    storageKey: "key",
    storageUrl: "https://blob.example/file",
    contentHash: null,
    attemptCount: 0,
    retryCount: 0,
    totalChunks: 0,
    indexedChunks: 0,
    ...overrides,
  };
}

function asStoredDocument(document: IngestionDocument) {
  return {
    ...document,
    errorMessage: null,
    processingStartedAt: null,
    processingCompletedAt: null,
    failureReason: null,
    durationMs: null,
    createdAt: new Date(1_000_000),
    updatedAt: new Date(1_000_000),
  } as never;
}

const sender: IngestionEventSender = {
  async send() {
    return undefined;
  },
};

test("rejects ingestion requests for documents the user does not own", async () => {
  await assert.rejects(
    () =>
      requestDocumentIngestion(
        input,
        sender,
        async () => null,
        async () => ({ eventId: "event", queued: true }),
        async () => ({ published: 1, failed: 0, claimed: 1 }),
      ),
    (error: unknown) => error instanceof HttpError && error.status === 404,
  );
});

test("refuses a document being deleted", async () => {
  const document = fakeDocument({ status: "DELETING" });
  await assert.rejects(
    () =>
      requestDocumentIngestion(
        input,
        sender,
        async () => asStoredDocument(document),
        async () => ({ eventId: "event", queued: true }),
        async () => ({ published: 1, failed: 0, claimed: 1 }),
      ),
    (error: unknown) => error instanceof HttpError && error.status === 409,
  );
});

test("returns an immediate queued response without waiting for ingestion", async () => {
  const document = fakeDocument();
  const sent: IngestionEventData[] = [];
  const result = await requestDocumentIngestion(
    input,
    {
      async send(params) {
        sent.push(params.data);
      },
    },
    async () => asStoredDocument(document),
    async (data) => ({ eventId: data.documentId, queued: true }),
    async (id, eventSender) => {
      await eventSender.send({
        eventId: id,
        data: {
          documentId: id,
          organizationId: input.organizationId,
          knowledgeBaseId: input.knowledgeBaseId,
          userId: input.userId,
          contentHash: null,
          force: false,
        },
      });
      return { published: 1, failed: 0, claimed: 1 };
    },
  );

  assert.equal(result.status, "QUEUED");
  assert.equal(result.jobId, `ingest-${input.documentId}`);
  assert.equal(sent.length, 1);
});

test("stops automatic retries once the limit is reached", async () => {
  const document = fakeDocument({ status: "FAILED", retryCount: 5 });
  await assert.rejects(
    () =>
      requestDocumentIngestion(
        input,
        sender,
        async () => asStoredDocument(document),
        async () => ({ eventId: "event", queued: true }),
        async () => ({ published: 1, failed: 0, claimed: 1 }),
      ),
    (error: unknown) => error instanceof HttpError && error.code === "RETRY_LIMIT",
  );
});

test("an explicit retry can requeue an exhausted document", async () => {
  const document = fakeDocument({ status: "FAILED", retryCount: 5 });
  const result = await retryDocumentIngestion(
    input,
    sender,
    async () => asStoredDocument(document),
    async (data) => {
      assert.equal(data.force, true);
      return { eventId: "event", queued: true };
    },
    async () => ({ published: 1, failed: 0, claimed: 1 }),
  );
  assert.equal(result.status, "QUEUED");
});

test("status reads are scoped to the owner", async () => {
  await assert.rejects(
    () =>
      getDocumentProcessingStatus(input, false, async () => null),
    (error: unknown) => error instanceof HttpError && error.status === 404,
  );
});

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

test("recovery requeues interrupted work and publishes durable events", async () => {
  const stale = fakeDocument({ status: "PROCESSING", attemptCount: 1 });
  const unqueued = fakeDocument({
    id: "88888888-8888-4888-8888-888888888888",
    status: "UPLOADED",
  });
  let queued = 0;

  const result = await recoverIngestionWork(sender, {
    config,
    findStale: async () => [stale],
    findUnqueued: async () => [unqueued],
    requeue: async () => true,
    queue: async () => {
      queued += 1;
      return { eventId: "event", queued: true };
    },
    publish: async () => ({ published: 2, failed: 0, claimed: 2 }),
  });

  assert.equal(result.requeued, 1);
  assert.equal(queued, 2);
  assert.equal(result.published.published, 2);
});
