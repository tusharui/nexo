import "dotenv/config";
import assert from "node:assert/strict";
import { test } from "node:test";
import { authorizeUpload, deleteDocument, type DocumentDeletionDeps } from "@/lib/documents/service";
import { resolveCitations } from "@/lib/generation/citations";
import type { GenerationResult } from "@/lib/generation/types";
import { HttpError } from "@/lib/http";
import {
  getDocumentProcessingStatus,
  requestDocumentIngestion,
} from "@/lib/ingestion/api";
import { processDocumentIngestion, type IngestionServiceDeps } from "@/lib/ingestion/service";
import type { IngestionDocument } from "@/lib/ingestion/types";
import { executeQuery } from "@/lib/query/engine";
import { clearQueryCache } from "@/lib/query/cache";
import type { DocumentCreateInput } from "@/lib/validation";

const userId = "user_owner";
const organizationId = "11111111-1111-4111-8111-111111111111";
const knowledgeBaseId = "22222222-2222-4222-8222-222222222222";
const documentId = "33333333-3333-4333-8333-333333333333";
const chunkId = "44444444-4444-4444-8444-444444444444";
const conversationId = "55555555-5555-4555-8555-555555555555";

function ingestionDeps(document: IngestionDocument, completed: string[]) {
  const deps: IngestionServiceDeps = {
    load: async () => ({ ...document }),
    begin: async (id, jobId, expected) => {
      if (expected !== null && document.attemptCount !== expected) {
        return { outcome: "conflict", documentId: id };
      }
      document.status = "PROCESSING";
      document.jobId = jobId;
      document.attemptCount += 1;
      return { outcome: "claimed", document: { ...document } };
    },
    finalize: async (input) => {
      document.status = input.status as typeof document.status;
      document.totalChunks = input.chunkCount ?? document.totalChunks;
      document.indexedChunks = input.vectorCount ?? document.indexedChunks;
      completed.push(document.status);
      return true;
    },
    setHash: async (_id, _attempt, hash) => {
      document.contentHash = hash;
      return true;
    },
    findDuplicate: async () => null,
    record: async () => undefined,
    stages: {
      extract: async () => ({ outcome: "completed", chunks: 1 }),
      chunk: async () => ({ outcome: "completed", chunks: 1 }),
      embed: async () => ({ outcome: "completed", chunks: 1 }),
      index: async () => ({ outcome: "completed", vectors: 1 }),
    },
    readBlob: async () => new TextEncoder().encode("Hybrid search combines dense and keyword retrieval."),
    getChunkIds: async () => [chunkId],
    hash: () => "content-hash",
    verifyVectors: async () => true,
    cleanupVectors: async () => undefined,
    retry: (async <T>(operation: () => Promise<T>) => operation()) as IngestionServiceDeps["retry"],
    config: {
      NEXO_INGESTION_MAX_ATTEMPTS: 5,
      NEXO_INGESTION_BASE_DELAY_MS: 10,
      NEXO_INGESTION_MAX_DELAY_MS: 50,
      NEXO_INGESTION_STAGE_RETRIES: 0,
      NEXO_INGESTION_STAGE_BASE_DELAY_MS: 1,
      NEXO_INGESTION_CONCURRENCY: 2,
      NEXO_INGESTION_OUTBOX_BATCH: 20,
      NEXO_INGESTION_STALE_MS: 900000,
      NEXO_INGESTION_TIMEOUT: "15m",
    },
    log: () => undefined,
    now: () => Date.now(),
    sleep: async () => undefined,
  };
  return deps;
}

const answer: GenerationResult = {
  answer: "Hybrid search combines dense and keyword retrieval [1].",
  citations: [
    {
      sourceId: "SOURCE_1",
      chunkId,
      documentId,
      documentName: "guide.txt",
      quote: "dense and keyword retrieval",
    },
  ],
  insufficientContext: false,
  retrieval: { searchQueries: ["What is hybrid search?"], candidateCount: 1, mode: "hybrid" },
};

test("full authenticated RAG workflow completes and isolates other users", async () => {
  clearQueryCache();
  const completed: string[] = [];
  const deleted: string[] = [];

  const upload = await authorizeUpload(
    {
      organizationId,
      knowledgeBaseId,
      userId,
      file: { filename: "guide.txt", mimeType: "text/plain", size: 56 },
    },
    {
      createDocument: async (_org, _user, _input: DocumentCreateInput) => ({
        id: documentId,
        storageKey: `organizations/${organizationId}/documents/${documentId}/guide.txt`,
      }),
      rateLimiter: () => undefined,
    },
  );
  assert.equal(upload.documentId, documentId);

  const document: IngestionDocument = {
    id: documentId,
    jobId: null,
    organizationId,
    knowledgeBaseId,
    uploadedBy: userId,
    status: "UPLOADED",
    storageKey: upload.pathname,
    storageUrl: "https://blob.example/guide.txt",
    contentHash: null,
    attemptCount: 0,
    retryCount: 0,
    totalChunks: 0,
    indexedChunks: 0,
  };
  const ingestion = await processDocumentIngestion(documentId, {}, ingestionDeps(document, completed));
  assert.equal(ingestion.outcome, "completed");
  assert.equal(completed.at(-1), "COMPLETED");
  assert.equal(document.status, "COMPLETED");

  const queued = await requestDocumentIngestion(
    { organizationId, userId, documentId },
    { send: async () => undefined },
    async () => ({
      ...document,
      errorMessage: null,
      processingStartedAt: null,
      processingCompletedAt: null,
      failureReason: null,
      durationMs: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    }) as never,
    async (data) => ({ eventId: data.documentId, queued: true }),
    async () => ({ published: 1, failed: 0, claimed: 1 }),
  );
  assert.equal(queued.status, "QUEUED");

  let streamed = 0;
  const query = await executeQuery(
    {
      userId,
      organizationId,
      knowledgeBaseId,
      conversationId,
      query: "What is hybrid search?",
      persist: true,
      onToken: () => {
        streamed += 1;
      },
    },
    {
      loadHistory: async () => ({
        conversationId,
        organizationId,
        userId,
        knowledgeBaseId,
        title: "New conversation",
        messages: [],
        truncated: false,
        totalMessages: 0,
      }),
      generate: async (params) => {
        params.onToken?.("token");
        return answer;
      },
      persist: async () => ({
        userMessageId: "user-message",
        assistantMessageId: "assistant-message",
        citations: [{ id: "citation-1", documentId, chunkId }],
      }),
    },
  );
  assert.equal(query.answer, answer.answer);
  assert.equal(query.persisted?.assistantMessageId, "assistant-message");
  assert.ok(streamed > 0);

  const validated = resolveCitations(
    answer.citations.map((citation) => ({
      source_id: citation.sourceId,
      chunk_id: citation.chunkId,
      document_id: citation.documentId,
      quote: citation.quote,
    })),
    [
    {
      sourceId: "SOURCE_1",
      chunkId,
      documentId,
      documentName: "guide.txt",
      content: "Hybrid search combines dense and keyword retrieval.",
      score: 1,
    },
    ],
  );
  assert.equal(validated.length, 1);

  const followUp = await executeQuery(
    {
      userId,
      organizationId,
      knowledgeBaseId,
      conversationId,
      query: "What are its advantages?",
    },
    {
      loadHistory: async () => ({
        conversationId,
        organizationId,
        userId,
        knowledgeBaseId,
        title: "Hybrid",
        messages: [
          { role: "user", content: "What is hybrid search?" },
          { role: "assistant", content: "Hybrid search combines dense and keyword retrieval." },
        ],
        truncated: false,
        totalMessages: 2,
      }),
      generate: async () => answer,
    },
  );
  assert.equal(followUp.processing.queryType, "follow_up");

  const deletionDeps: DocumentDeletionDeps = {
    getDocument: async () => ({ id: documentId, storageKey: document.storageKey }),
    claimDeletion: async () => ({
      outcome: "claimed",
      documentId,
      storageKey: document.storageKey,
      knowledgeBaseId,
    }),
    deleteRecord: async () => {
      deleted.push("database");
    },
    markDeletionFailed: async () => undefined,
    deleteIndex: async () => {
      deleted.push("qdrant");
      return { deleted: true };
    },
    blob: {
      delete: async () => {
        deleted.push("blob");
      },
    },
  };
  await deleteDocument(organizationId, userId, documentId, deletionDeps);
  assert.deepEqual(deleted, ["qdrant", "blob", "database"]);

  await assert.rejects(
    () =>
      getDocumentProcessingStatus(
        { organizationId, userId: "other_user", documentId },
        false,
        async () => null,
      ),
    (error: unknown) => error instanceof HttpError && error.status === 404,
  );
  await assert.rejects(
    () =>
      requestDocumentIngestion(
        { organizationId, userId: "other_user", documentId },
        { send: async () => undefined },
        async () => null,
        async () => ({ eventId: "e", queued: false }),
        async () => ({ published: 0, failed: 0, claimed: 0 }),
      ),
    (error: unknown) => error instanceof HttpError && error.status === 404,
  );
});
