import "dotenv/config";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { randomUUID } from "node:crypto";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";

import { indexDocumentChunks, deleteDocumentIndex } from "@/lib/qdrant/service";
import { toQdrantPointId } from "@/lib/qdrant/ids";
import type { QdrantGateway } from "@/lib/qdrant/types";

const suffix = randomUUID().slice(0, 8);
const owner = `user_owner_${suffix}`;
const member = `user_member_${suffix}`;
const outsider = `user_other_${suffix}`;

let organizationA!: { id: string };
let organizationB!: { id: string };
let knowledgeBaseA!: { id: string };
let successDocumentId = "";

before(async () => {
  organizationA = await prisma.organization.create({
    data: { name: "Qdrant Org A", slug: `qdrant-a-${suffix}` },
  });
  organizationB = await prisma.organization.create({
    data: { name: "Qdrant Org B", slug: `qdrant-b-${suffix}` },
  });
  await prisma.membership.createMany({
    data: [
      { organizationId: organizationA.id, userId: owner, role: "OWNER" },
      { organizationId: organizationA.id, userId: member, role: "MEMBER" },
      { organizationId: organizationB.id, userId: outsider, role: "OWNER" },
    ],
  });
  knowledgeBaseA = await prisma.knowledgeBase.create({
    data: { organizationId: organizationA.id, name: "Qdrant docs" },
  });
});

after(async () => {
  await prisma.organization.deleteMany({
    where: { id: { in: [organizationA.id, organizationB.id] } },
  });
  await prisma.$disconnect();
});

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

async function createIndexedReadyDocument(
  filename: string,
  contents: string[],
  uploadedBy = owner,
): Promise<string> {
  const document = await prisma.document.create({
    data: {
      knowledgeBaseId: knowledgeBaseA.id,
      uploadedBy,
      name: filename,
      originalFilename: filename,
      mimeType: "text/plain",
      fileSize: 100,
      storageKey: `organizations/${organizationA.id}/documents/${randomUUID()}.txt`,
      status: "EMBEDDED",
      totalChunks: contents.length,
    },
  });
  await prisma.documentChunk.createMany({
    data: contents.map((content, index) => ({
      documentId: document.id,
      chunkIndex: index,
      content,
      tokenCount: 0,
      metadata: {
        documentId: document.id,
        organizationId: organizationA.id,
        knowledgeBaseId: knowledgeBaseA.id,
        filename,
        startChar: index * 20,
        endChar: index * 20 + content.length,
        characterCount: content.length,
      },
    })),
  });
  const chunks = await prisma.documentChunk.findMany({
    where: { documentId: document.id },
    orderBy: { chunkIndex: "asc" },
  });
  await prisma.chunkEmbedding.createMany({
    data: chunks.map((chunk) => ({
      chunkId: chunk.id,
      model: "gemini-embedding-001",
      dimensions: 768,
      status: "SUCCEEDED",
      contentHash: hash(chunk.content),
      generatedAt: new Date(),
    })),
  });
  return document.id;
}

function makeGateway(
  options: {
    existingIds?: string[];
    upsertFailBatch?: number;
    upsertError?: Error;
    retrieveVectors?: Map<string, number[]>;
    scrollPages?: string[][];
  } = {},
): QdrantGateway & { upsertCalls: unknown[]; deleteCalls: unknown[] } {
  const upsertCalls: unknown[] = [];
  const deleteCalls: unknown[] = [];
  let scrollIndex = 0;
  const pages = options.scrollPages ?? [options.existingIds ?? []];

  return {
    upsertCalls,
    deleteCalls,
    getCollection: async () => ({
      config: { params: { vectors: { size: 4, distance: "Cosine" } } },
      payload_schema: { organizationId: {}, knowledgeBaseId: {}, documentId: {} },
    }),
    createCollection: async () => ({}),
    createPayloadIndex: async () => ({}),
    upsert: async (_name, body) => {
      const points = (body as { points: unknown[] }).points;
      if (options.upsertFailBatch && upsertCalls.length + 1 === options.upsertFailBatch) {
        throw options.upsertError ?? new Error("upsert failed");
      }
      upsertCalls.push(points);
      return {};
    },
    delete: async (_name, body) => {
      deleteCalls.push(body);
      return {};
    },
    retrieve: async (_name, body) => {
      const ids = (body as { ids: string[] }).ids;
      return ids.map((id) => ({
        id,
        vector: options.retrieveVectors?.get(id) ?? Array.from({ length: 768 }, () => 0.1),
      }));
    },
    scroll: async () => {
      const page = pages[scrollIndex] ?? [];
      scrollIndex += 1;
      return { points: page.map((id) => ({ id })), next_page_offset: null };
    },
  };
}

const config = { vectorSize: 768, batchSize: 2, maxRetries: 0, retryDelayMs: 1, collectionName: "test_collection", url: "http://localhost", apiKey: "test", timeoutMs: 1000 };

test("indexes a document and writes stable point IDs", async () => {
  successDocumentId = await createIndexedReadyDocument("index.txt", [
    "First chunk content.",
    "Second chunk content.",
    "Third chunk content.",
  ]);
  const gateway = makeGateway();
  const outcome = await indexDocumentChunks(successDocumentId, {
    gateway,
    ensureCollection: async () => undefined,
    config,
    embeddingConfig: { model: "gemini-embedding-001", dimensions: 768 },
  });

  console.log("QDRANT_OUTCOME", JSON.stringify(outcome));
  assert.equal(outcome.outcome, "indexed");
  if (outcome.outcome !== "indexed") return;
  assert.equal(outcome.pointCount, 3);
  assert.equal(gateway.upsertCalls.length, 2);

  const chunks = await prisma.documentChunk.findMany({
    where: { documentId: successDocumentId },
    orderBy: { chunkIndex: "asc" },
  });
  const firstPoints = gateway.upsertCalls[0] as Array<{ id: string; payload: { chunkId: string; organizationId: string } }>;
  assert.equal(firstPoints[0]?.id, toQdrantPointId(chunks[0]!.id));
  assert.equal(firstPoints[0]?.payload.organizationId, organizationA.id);
  assert.equal(firstPoints[0]?.payload.chunkId, chunks[0]?.id);

  const stored = await prisma.document.findUnique({
    where: { id: successDocumentId },
    select: { status: true, indexedChunks: true, indexingError: true },
  });
  assert.equal(stored?.status, "INDEXED");
  assert.equal(stored?.indexedChunks, 3);
  assert.equal(stored?.indexingError, null);
});

test("reindexing is idempotent and reuses point IDs", async () => {
  const before = await prisma.document.findUnique({
    where: { id: successDocumentId },
    select: { indexedChunks: true },
  });
  const gateway = makeGateway();
  const outcome = await indexDocumentChunks(successDocumentId, {
    gateway,
    ensureCollection: async () => undefined,
    config,
    embeddingConfig: { model: "gemini-embedding-001", dimensions: 768 },
  });

  assert.equal(outcome.outcome, "indexed");
  const after = await prisma.document.findUnique({
    where: { id: successDocumentId },
    select: { indexedChunks: true },
  });
  assert.equal(after?.indexedChunks, before?.indexedChunks);
  assert.equal(gateway.upsertCalls.length, 2);
});

test("reconciliation deletes obsolete points", async () => {
  const chunks = await prisma.documentChunk.findMany({
    where: { documentId: successDocumentId },
    orderBy: { chunkIndex: "asc" },
  });
  await prisma.documentChunk.delete({ where: { id: chunks[2]!.id } });

  const obsoleteId = toQdrantPointId(chunks[2]!.id);
  const gateway = makeGateway({ existingIds: [obsoleteId], scrollPages: [[obsoleteId]] });
  const outcome = await indexDocumentChunks(successDocumentId, {
    gateway,
    ensureCollection: async () => undefined,
    config,
    embeddingConfig: { model: "gemini-embedding-001", dimensions: 768 },
  });

  assert.equal(outcome.outcome, "indexed");
  if (outcome.outcome !== "indexed") return;
  assert.equal(outcome.pointCount, 2);
  assert.equal(gateway.deleteCalls.length, 1);

  const stored = await prisma.document.findUnique({
    where: { id: successDocumentId },
    select: { status: true, indexedChunks: true },
  });
  assert.equal(stored?.status, "INDEXED");
  assert.equal(stored?.indexedChunks, 2);
});

test("partial batch failure keeps the document retryable", async () => {
  const documentId = await createIndexedReadyDocument("partial.txt", [
    "First chunk.",
    "Second chunk.",
    "Third chunk.",
  ]);
  const gateway = makeGateway({ upsertFailBatch: 2 });
  const outcome = await indexDocumentChunks(documentId, {
    gateway,
    ensureCollection: async () => undefined,
    config,
    embeddingConfig: { model: "gemini-embedding-001", dimensions: 768 },
  });

  assert.equal(outcome.outcome, "failed");
  if (outcome.outcome !== "failed") return;
  assert.equal(outcome.error.code, "BATCH_FAILED");
  assert.equal(outcome.failedCount, 1);

  const stored = await prisma.document.findUnique({
    where: { id: documentId },
    select: { status: true, indexedChunks: true },
  });
  assert.equal(stored?.status, "FAILED");
  assert.equal(stored?.indexedChunks, 2);
});

test("invalid stored vectors fail before upsert", async () => {
  const documentId = await createIndexedReadyDocument("bad-vector.txt", ["Bad vector chunk."]);
  const chunk = await prisma.documentChunk.findFirst({ where: { documentId } });
  assert.ok(chunk);
  const gateway = makeGateway({
    retrieveVectors: new Map([[toQdrantPointId(chunk.id), Array.from({ length: 767 }, () => 1)]]),
  });
  const outcome = await indexDocumentChunks(documentId, {
    gateway,
    ensureCollection: async () => undefined,
    config,
    embeddingConfig: { model: "gemini-embedding-001", dimensions: 768 },
  });

  assert.equal(outcome.outcome, "failed");
  if (outcome.outcome !== "failed") return;
  assert.equal(outcome.error.code, "INVALID_VECTOR");
  assert.equal(gateway.upsertCalls.length, 0);
});

test("unauthorized indexing is refused", async () => {
  const documentId = await createIndexedReadyDocument("foreign.txt", ["Foreign chunk."], outsider);
  const gateway = makeGateway();
  const outcome = await indexDocumentChunks(documentId, {
    gateway,
    ensureCollection: async () => undefined,
    config,
    embeddingConfig: { model: "gemini-embedding-001", dimensions: 768 },
  });

  assert.equal(outcome.outcome, "failed");
  if (outcome.outcome === "failed") {
    assert.equal(outcome.error.code, "UNAUTHORIZED");
  }
  assert.equal(gateway.upsertCalls.length, 0);
});

test("documents without chunks are marked INDEXED", async () => {
  const document = await prisma.document.create({
    data: {
      knowledgeBaseId: knowledgeBaseA.id,
      uploadedBy: owner,
      name: "empty.txt",
      originalFilename: "empty.txt",
      mimeType: "text/plain",
      fileSize: 1,
      storageKey: `organizations/${organizationA.id}/documents/${randomUUID()}.txt`,
      status: "CHUNKED",
      totalChunks: 0,
    },
  });
  const gateway = makeGateway();
  const outcome = await indexDocumentChunks(document.id, {
    gateway,
    ensureCollection: async () => undefined,
    config,
    embeddingConfig: { model: "gemini-embedding-001", dimensions: 768 },
  });

  assert.equal(outcome.outcome, "indexed");
  if (outcome.outcome !== "indexed") return;
  assert.equal(outcome.pointCount, 0);
  const stored = await prisma.document.findUnique({
    where: { id: document.id },
    select: { status: true, indexedChunks: true },
  });
  assert.equal(stored?.status, "INDEXED");
  assert.equal(stored?.indexedChunks, 0);
});

test("document index deletion removes vectors and resets status", async () => {
  const gateway = makeGateway();
  const deleted = await deleteDocumentIndex(successDocumentId, organizationA.id, {
    gateway,
    ensureCollection: async () => undefined,
    config,
  });

  assert.equal(deleted.deleted, true);
  assert.equal(gateway.deleteCalls.length, 1);
  const stored = await prisma.document.findUnique({
    where: { id: successDocumentId },
    select: { status: true, indexedChunks: true, indexingError: true },
  });
  assert.equal(stored?.status, "EMBEDDED");
  assert.equal(stored?.indexedChunks, 0);
  assert.equal(stored?.indexingError, null);
});

test("cross-organization deletion is refused", async () => {
  const gateway = makeGateway();
  const deleted = await deleteDocumentIndex(successDocumentId, organizationB.id, {
    gateway,
    ensureCollection: async () => undefined,
    config,
  });

  assert.equal(deleted.deleted, false);
  assert.equal(gateway.deleteCalls.length, 0);
});
