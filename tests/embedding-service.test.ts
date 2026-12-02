import "dotenv/config";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { AuthorizationError } from "@/lib/db/access";

import { getDocumentEmbeddingsForMember } from "@/lib/embeddings/persistence";
import { embedDocumentChunks } from "@/lib/embeddings/service";
import type { EmbeddingClient } from "@/lib/embeddings/types";

const suffix = randomUUID().slice(0, 8);
const owner = `user_owner_${suffix}`;
const member = `user_member_${suffix}`;
const outsider = `user_other_${suffix}`;

let organizationA!: { id: string };
let organizationB!: { id: string };
let knowledgeBaseA!: { id: string };
let successDocumentId = "";
let clientCalls = 0;

before(async () => {
  organizationA = await prisma.organization.create({
    data: { name: "Embedding Org A", slug: `embedding-a-${suffix}` },
  });
  organizationB = await prisma.organization.create({
    data: { name: "Embedding Org B", slug: `embedding-b-${suffix}` },
  });
  await prisma.membership.createMany({
    data: [
      { organizationId: organizationA.id, userId: owner, role: "OWNER" },
      { organizationId: organizationA.id, userId: member, role: "MEMBER" },
      { organizationId: organizationB.id, userId: outsider, role: "OWNER" },
    ],
  });
  knowledgeBaseA = await prisma.knowledgeBase.create({
    data: { organizationId: organizationA.id, name: "Embedding docs" },
  });
});

after(async () => {
  await prisma.organization.deleteMany({
    where: { id: { in: [organizationA.id, organizationB.id] } },
  });
  await prisma.$disconnect();
});

function makeClient(
  responder: (texts: string[]) => Array<{ vector: number[]; status: "SUCCESS" | "FAILED"; error?: string }>,
): EmbeddingClient {
  return {
    embedTexts: async (params) => {
      clientCalls += 1;
      return params.texts.map((_, index) => {
        const result = responder(params.texts)[index];
        return {
          index,
          vector: result?.vector ?? [],
          status: result?.status ?? "FAILED",
          error: result?.error,
        };
      });
    },
  };
}

async function createChunkedDocument(
  filename: string,
  uploadedBy = owner,
  contents = ["First chunk content.", "Second chunk content."],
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
      status: "CHUNKED",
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
        startChar: index * 10,
        endChar: index * 10 + content.length,
        characterCount: content.length,
      },
    })),
  });
  return document.id;
}

const config = { model: "gemini-embedding-001", dimensions: 128, batchSize: 2, maxRetries: 0, retryDelayMs: 1 };

test("successful embedding persists metadata and EMBEDDED status", async () => {
  successDocumentId = await createChunkedDocument("success.txt");
  clientCalls = 0;
  const outcome = await embedDocumentChunks(successDocumentId, {
    client: makeClient(() => [
      { vector: Array.from({ length: 128 }, (_, i) => i + 1), status: "SUCCESS" },
      { vector: Array.from({ length: 128 }, (_, i) => 128 - i), status: "SUCCESS" },
    ]),
    config,
  });

  assert.equal(outcome.outcome, "embedded");
  if (outcome.outcome !== "embedded") return;
  assert.equal(outcome.embeddings.length, 2);

  const document = await prisma.document.findUnique({
    where: { id: successDocumentId },
    select: { status: true, errorMessage: true },
  });
  assert.equal(document?.status, "EMBEDDED");
  assert.equal(document?.errorMessage, null);

  const embeddings = await prisma.chunkEmbedding.findMany({
    where: { chunk: { documentId: successDocumentId } },
    orderBy: { chunk: { chunkIndex: "asc" } },
  });
  assert.equal(embeddings.length, 2);
  assert.ok(embeddings.every((embedding) => embedding.status === "SUCCEEDED"));
  assert.ok(embeddings.every((embedding) => embedding.contentHash !== null));
  assert.ok(embeddings.every((embedding) => embedding.generatedAt !== null));
  assert.equal(embeddings[0]?.model, "gemini-embedding-001");
  assert.equal(embeddings[0]?.dimensions, 128);
});

test("retries are idempotent when embeddings are already valid", async () => {
  const beforeCalls = clientCalls;
  const outcome = await embedDocumentChunks(successDocumentId, {
    client: makeClient(() => [
      { vector: Array.from({ length: 128 }, () => 9), status: "SUCCESS" },
    ]),
    config,
  });

  assert.deepEqual(outcome, {
    outcome: "skipped",
    documentId: successDocumentId,
    reason: "already_done",
  });
  assert.equal(clientCalls, beforeCalls);
});

test("re-embeds chunks when their content changes", async () => {
  const chunk = await prisma.documentChunk.findFirst({
    where: { documentId: successDocumentId },
    orderBy: { chunkIndex: "asc" },
  });
  assert.ok(chunk);
  await prisma.documentChunk.update({
    where: { id: chunk.id },
    data: { content: "Changed chunk content." },
  });

  clientCalls = 0;
  const outcome = await embedDocumentChunks(successDocumentId, {
    client: makeClient(() => [
      { vector: Array.from({ length: 128 }, () => 1), status: "SUCCESS" },
      { vector: Array.from({ length: 128 }, () => 2), status: "SUCCESS" },
    ]),
    config,
  });

  assert.equal(outcome.outcome, "embedded");
  const embedding = await prisma.chunkEmbedding.findUnique({
    where: { chunkId: chunk.id },
  });
  assert.notEqual(embedding?.contentHash, null);
  assert.equal(clientCalls, 1);
});

test("re-embeds when the configured model changes", async () => {
  clientCalls = 0;
  const outcome = await embedDocumentChunks(successDocumentId, {
    client: makeClient(() => [
      { vector: Array.from({ length: 128 }, () => 1), status: "SUCCESS" },
      { vector: Array.from({ length: 128 }, () => 2), status: "SUCCESS" },
    ]),
    config: { ...config, model: "gemini-embedding-002" },
  });

  assert.equal(outcome.outcome, "embedded");
  const embeddings = await prisma.chunkEmbedding.findMany({
    where: { chunk: { documentId: successDocumentId } },
  });
  assert.ok(embeddings.every((embedding) => embedding.model === "gemini-embedding-002"));
});

test("partial failures persist FAILED chunks and set the document to FAILED", async () => {
  const documentId = await createChunkedDocument("partial.txt");
  clientCalls = 0;
  const outcome = await embedDocumentChunks(documentId, {
    client: makeClient(() => [
      { vector: Array.from({ length: 128 }, () => 1), status: "SUCCESS" },
      { vector: [], status: "FAILED", error: "temporary failure" },
    ]),
    config,
  });

  assert.equal(outcome.outcome, "failed");
  if (outcome.outcome === "failed") {
    assert.equal(outcome.error.code, "BATCH_FAILED");
    assert.equal(outcome.failedChunkIds?.length, 1);
  }

  const document = await prisma.document.findUnique({
    where: { id: documentId },
    select: { status: true, errorMessage: true },
  });
  assert.equal(document?.status, "FAILED");
  assert.ok(document?.errorMessage);

  const embeddings = await prisma.chunkEmbedding.findMany({
    where: { chunk: { documentId } },
    orderBy: { chunk: { chunkIndex: "asc" } },
  });
  assert.equal(embeddings[0]?.status, "SUCCEEDED");
  assert.equal(embeddings[1]?.status, "FAILED");
  assert.equal(embeddings[1]?.errorMessage, "temporary failure");
});

test("unauthorized embedding is refused before reading chunks", async () => {
  const documentId = await createChunkedDocument("foreign.txt", outsider);
  clientCalls = 0;
  const outcome = await embedDocumentChunks(documentId);
  assert.equal(outcome.outcome, "failed");
  if (outcome.outcome === "failed") {
    assert.equal(outcome.error.code, "UNAUTHORIZED");
  }
  assert.equal(clientCalls, 0);
  const document = await prisma.document.findUnique({
    where: { id: documentId },
    select: { status: true },
  });
  assert.equal(document?.status, "CHUNKED");
});

test("documents with no chunks are marked EMBEDDED", async () => {
  const document = await prisma.document.create({
    data: {
      knowledgeBaseId: knowledgeBaseA.id,
      uploadedBy: owner,
      name: "empty-chunks.txt",
      originalFilename: "empty-chunks.txt",
      mimeType: "text/plain",
      fileSize: 1,
      storageKey: `organizations/${organizationA.id}/documents/${randomUUID()}.txt`,
      status: "CHUNKED",
      totalChunks: 0,
    },
  });

  const outcome = await embedDocumentChunks(document.id, { config });
  assert.equal(outcome.outcome, "embedded");
  if (outcome.outcome === "embedded") {
    assert.equal(outcome.embeddings.length, 0);
  }
  const stored = await prisma.document.findUnique({
    where: { id: document.id },
    select: { status: true },
  });
  assert.equal(stored?.status, "EMBEDDED");
});

test("embedding reads are restricted to authorized organization members", async () => {
  const visible = await getDocumentEmbeddingsForMember(
    organizationA.id,
    member,
    successDocumentId,
  );
  assert.ok(visible);
  assert.ok(visible.chunks.length > 0);

  await assert.rejects(
    () => getDocumentEmbeddingsForMember(organizationA.id, outsider, successDocumentId),
    AuthorizationError,
  );
  assert.equal(
    await getDocumentEmbeddingsForMember(organizationB.id, outsider, successDocumentId),
    null,
  );
});
