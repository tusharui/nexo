import "dotenv/config";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { AuthorizationError } from "@/lib/db/access";
import { chunkDocument } from "@/lib/chunking/chunk";
import { ChunkingError } from "@/lib/chunking/errors";
import {
  getDocumentChunksForMember,
  persistChunks,
  validateChunksForPersistence,
} from "@/lib/chunking/persistence";
import { chunkExtractedDocument } from "@/lib/chunking/service";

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
    data: { name: "Chunk Org A", slug: `chunk-a-${suffix}` },
  });
  organizationB = await prisma.organization.create({
    data: { name: "Chunk Org B", slug: `chunk-b-${suffix}` },
  });
  await prisma.membership.createMany({
    data: [
      { organizationId: organizationA.id, userId: owner, role: "OWNER" },
      { organizationId: organizationA.id, userId: member, role: "MEMBER" },
      { organizationId: organizationB.id, userId: outsider, role: "OWNER" },
    ],
  });
  knowledgeBaseA = await prisma.knowledgeBase.create({
    data: { organizationId: organizationA.id, name: "Chunk docs" },
  });
});

after(async () => {
  await prisma.organization.deleteMany({
    where: { id: { in: [organizationA.id, organizationB.id] } },
  });
  await prisma.$disconnect();
});

async function createExtractedDocument(
  filename: string,
  uploadedBy = owner,
): Promise<string> {
  const document = await prisma.document.create({
    data: {
      knowledgeBaseId: knowledgeBaseA.id,
      uploadedBy,
      name: filename,
      originalFilename: filename,
      mimeType: "text/plain",
      fileSize: 64,
      storageKey: `organizations/${organizationA.id}/documents/${randomUUID()}.txt`,
      status: "EXTRACTED",
      extraction: {
        create: {
          text: "First paragraph with useful words. ".repeat(45),
          metadata: {
            filename,
            mimeType: "text/plain",
            fileSize: 64,
            wordCount: 225,
            characterCount: 1620,
            extractionMethod: "utf8-text",
          },
          sections: [{ text: "First paragraph with useful words. ".repeat(45) }],
          wordCount: 225,
          characterCount: 1620,
          extractionMethod: "utf8-text",
        },
      },
    },
  });
  return document.id;
}

test("successful chunking persists chunks and metadata", async () => {
  successDocumentId = await createExtractedDocument("success.txt");

  const outcome = await chunkExtractedDocument(successDocumentId);
  assert.equal(outcome.outcome, "chunked");
  if (outcome.outcome !== "chunked") return;

  assert.ok(outcome.chunks.length > 1);
  const stored = await prisma.document.findUnique({
    where: { id: successDocumentId },
    select: { status: true, totalChunks: true, errorMessage: true },
  });
  assert.equal(stored?.status, "CHUNKED");
  assert.equal(stored?.totalChunks, outcome.chunks.length);
  assert.equal(stored?.errorMessage, null);

  const chunks = await prisma.documentChunk.findMany({
    where: { documentId: successDocumentId },
    orderBy: { chunkIndex: "asc" },
  });
  assert.equal(chunks.length, outcome.chunks.length);
  assert.equal(chunks[0]?.chunkIndex, 0);
  assert.equal(chunks[0]?.tokenCount, 0);
  assert.ok(chunks[0]?.metadata && typeof chunks[0].metadata === "object");
});

test("retries skip already chunked documents", async () => {
  const before = await prisma.documentChunk.count({
    where: { documentId: successDocumentId },
  });
  const outcome = await chunkExtractedDocument(successDocumentId);
  assert.deepEqual(outcome, {
    outcome: "skipped",
    documentId: successDocumentId,
    reason: "already_done",
  });
  assert.equal(
    await prisma.documentChunk.count({ where: { documentId: successDocumentId } }),
    before,
  );
});

test("unauthorized chunking is refused before claiming the document", async () => {
  const documentId = await createExtractedDocument("foreign.txt", outsider);
  const outcome = await chunkExtractedDocument(documentId);
  assert.equal(outcome.outcome, "failed");
  if (outcome.outcome === "failed") {
    assert.equal(outcome.error.code, "UNAUTHORIZED");
  }
  assert.equal(
    await prisma.documentChunk.count({ where: { documentId } }),
    0,
  );
  const stored = await prisma.document.findUnique({
    where: { id: documentId },
    select: { status: true },
  });
  assert.equal(stored?.status, "EXTRACTED");
});

test("chunk output is validated before old chunks are deleted", async () => {
  const existing = await prisma.documentChunk.count({
    where: { documentId: successDocumentId },
  });
  assert.ok(existing > 0);

  const invalid = chunkDocument({
    text: "Replacement text with meaningful content.",
    document: {
      id: successDocumentId,
      organizationId: organizationA.id,
      knowledgeBaseId: knowledgeBaseA.id,
      filename: "success.txt",
    },
  });
  const tampered = invalid.map((chunk, index) => ({
    ...chunk,
    index: index + 1,
  }));

  assert.throws(
    () => validateChunksForPersistence(successDocumentId, tampered),
    (error: unknown) =>
      error instanceof ChunkingError && error.code === "INVALID_CHUNKS",
  );
  await assert.rejects(
    () => persistChunks(successDocumentId, tampered),
    ChunkingError,
  );
  assert.equal(
    await prisma.documentChunk.count({ where: { documentId: successDocumentId } }),
    existing,
  );
});

test("reprocessing replaces old chunks safely", async () => {
  const replacement = chunkDocument({
    text: "Replacement text with meaningful content. ".repeat(20),
    document: {
      id: successDocumentId,
      organizationId: organizationA.id,
      knowledgeBaseId: knowledgeBaseA.id,
      filename: "success.txt",
    },
    config: { chunkSize: 120, chunkOverlap: 20, minChunkSize: 20 },
  });
  await persistChunks(successDocumentId, replacement);

  const stored = await prisma.documentChunk.findMany({
    where: { documentId: successDocumentId },
    orderBy: { chunkIndex: "asc" },
  });
  assert.equal(stored.length, replacement.length);
  assert.deepEqual(
    stored.map((chunk) => chunk.chunkIndex),
    replacement.map((chunk) => chunk.index),
  );
});

test("persistence failures set FAILED with a safe message", async () => {
  const documentId = await createExtractedDocument("failure.txt");
  const outcome = await chunkExtractedDocument(documentId, {
    persist: async () => {
      throw new Error("database unavailable");
    },
  });
  assert.equal(outcome.outcome, "failed");
  if (outcome.outcome === "failed") {
    assert.equal(outcome.error.code, "INTERNAL_ERROR");
  }
  const stored = await prisma.document.findUnique({
    where: { id: documentId },
    select: { status: true, errorMessage: true },
  });
  assert.equal(stored?.status, "FAILED");
  assert.ok(stored?.errorMessage);
  assert.ok(!stored.errorMessage.includes("database unavailable"));
});

test("chunk reads are restricted to authorized organization members", async () => {
  const visible = await getDocumentChunksForMember(
    organizationA.id,
    member,
    successDocumentId,
  );
  assert.ok(visible);
  assert.ok(visible.chunks.length > 0);

  await assert.rejects(
    () => getDocumentChunksForMember(organizationA.id, outsider, successDocumentId),
    AuthorizationError,
  );
  assert.equal(
    await getDocumentChunksForMember(organizationB.id, outsider, successDocumentId),
    null,
  );
});

test("documents without extraction results are skipped", async () => {
  const document = await prisma.document.create({
    data: {
      knowledgeBaseId: knowledgeBaseA.id,
      uploadedBy: owner,
      name: "no-extraction.txt",
      originalFilename: "no-extraction.txt",
      mimeType: "text/plain",
      fileSize: 10,
      storageKey: `organizations/${organizationA.id}/documents/${randomUUID()}.txt`,
      status: "PENDING",
    },
  });
  const outcome = await chunkExtractedDocument(document.id);
  assert.deepEqual(outcome, {
    outcome: "skipped",
    documentId: document.id,
    reason: "not_found",
  });
});
