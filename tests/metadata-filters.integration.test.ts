import "dotenv/config";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { resolveRetrievalFilters } from "@/lib/retrieval/filters/schema";
import { searchKeywordChunks } from "@/lib/retrieval/keyword";

const enabled = process.env.NEXO_RUN_DB_TESTS === "1";
const suffix = randomUUID().slice(0, 8);
let organizationId = "";
let knowledgeBaseId = "";
let pdfDocumentId = "";
let txtDocumentId = "";
let oldDocumentId = "";
let pdfChunkId = "";
let txtChunkId = "";
let oldChunkId = "";

before(async () => {
  if (!enabled) return;
  organizationId = randomUUID();
  knowledgeBaseId = randomUUID();
  pdfDocumentId = randomUUID();
  txtDocumentId = randomUUID();
  oldDocumentId = randomUUID();
  pdfChunkId = randomUUID();
  txtChunkId = randomUUID();
  oldChunkId = randomUUID();

  await prisma.organization.create({
    data: {
      id: organizationId,
      name: "Filter Org",
      slug: `filter-${suffix}`,
      knowledgeBases: { create: { id: knowledgeBaseId, name: "Filter docs" } },
    },
  });
  await prisma.document.createMany({
    data: [
      {
        id: pdfDocumentId,
        knowledgeBaseId,
        uploadedBy: "integration-user",
        name: "billing-guide.pdf",
        originalFilename: "billing-guide.pdf",
        mimeType: "application/pdf",
        fileSize: 1024,
        storageKey: `filter/${suffix}/pdf`,
        status: "COMPLETED",
      },
      {
        id: txtDocumentId,
        knowledgeBaseId,
        uploadedBy: "integration-user",
        name: "support-notes.txt",
        originalFilename: "support-notes.txt",
        mimeType: "text/plain",
        fileSize: 1024,
        storageKey: `filter/${suffix}/txt`,
        status: "COMPLETED",
      },
      {
        id: oldDocumentId,
        knowledgeBaseId,
        uploadedBy: "integration-user",
        name: "legacy-notes.pdf",
        originalFilename: "legacy-notes.pdf",
        mimeType: "application/pdf",
        fileSize: 1024,
        storageKey: `filter/${suffix}/old`,
        status: "COMPLETED",
        createdAt: new Date("2020-01-01T00:00:00.000Z"),
      },
    ],
  });
  await prisma.documentChunk.createMany({
    data: [
      {
        id: pdfChunkId,
        documentId: pdfDocumentId,
        chunkIndex: 0,
        content: "Shared onboarding keyword for filter tests.",
        tokenCount: 10,
        metadata: { tags: ["billing"], categories: ["reference"], sourceType: "manual" },
      },
      {
        id: txtChunkId,
        documentId: txtDocumentId,
        chunkIndex: 0,
        content: "Shared onboarding keyword for filter tests.",
        tokenCount: 10,
        metadata: { tags: ["support"], categories: ["notes"], sourceType: "generated" },
      },
      {
        id: oldChunkId,
        documentId: oldDocumentId,
        chunkIndex: 0,
        content: "Shared onboarding keyword for filter tests.",
        tokenCount: 10,
        metadata: { tags: ["billing"], categories: ["reference"], sourceType: "manual" },
      },
    ],
  });
});

after(async () => {
  if (!enabled) return;
  await prisma.organization.deleteMany({ where: { id: organizationId } });
  await prisma.$disconnect();
});

function search(filters: Record<string, unknown>) {
  const resolved = resolveRetrievalFilters(filters, organizationId, knowledgeBaseId);
  return searchKeywordChunks({ ...resolved, query: "onboarding keyword", limit: 10 });
}

test("filters by single and multiple document IDs", { skip: !enabled }, async () => {
  const single = await search({ documentId: pdfDocumentId });
  assert.deepEqual(single.results.map((item) => item.chunkId), [pdfChunkId]);
  const multiple = await search({ documentIds: [pdfDocumentId, txtDocumentId] });
  assert.deepEqual(
    multiple.results.map((item) => item.chunkId).sort(),
    [pdfChunkId, txtChunkId].sort(),
  );
});

test("filters by filename, MIME type and extension", { skip: !enabled }, async () => {
  const filename = await search({ filename: "support-notes.txt" });
  assert.deepEqual(filename.results.map((item) => item.chunkId), [txtChunkId]);
  const mime = await search({ mimeType: "text/plain" });
  assert.deepEqual(mime.results.map((item) => item.chunkId), [txtChunkId]);
  const extension = await search({ fileExtension: ".pdf" });
  assert.deepEqual(extension.results.map((item) => item.chunkId).sort(), [pdfChunkId, oldChunkId].sort());
});

test("filters by upload date range", { skip: !enabled }, async () => {
  const recent = await search({ uploadedAfter: "2024-01-01T00:00:00.000Z" });
  assert.ok(!recent.results.some((item) => item.chunkId === oldChunkId));
  const old = await search({ uploadedBefore: "2021-01-01T00:00:00.000Z" });
  assert.deepEqual(old.results.map((item) => item.chunkId), [oldChunkId]);
});

test("filters by tags, categories and source type", { skip: !enabled }, async () => {
  const tags = await search({ tags: ["support"] });
  assert.deepEqual(tags.results.map((item) => item.chunkId), [txtChunkId]);
  const categories = await search({ categories: ["reference"] });
  assert.deepEqual(categories.results.map((item) => item.chunkId).sort(), [pdfChunkId, oldChunkId].sort());
  const source = await search({ sourceType: "manual" });
  assert.deepEqual(source.results.map((item) => item.chunkId).sort(), [pdfChunkId, oldChunkId].sort());
});

test("applies combined filters atomically", { skip: !enabled }, async () => {
  const result = await search({
    documentIds: [pdfDocumentId, txtDocumentId],
    fileExtension: "pdf",
    tags: ["billing"],
    sourceType: "manual",
    uploadedAfter: "2024-01-01T00:00:00.000Z",
  });
  assert.deepEqual(result.results.map((item) => item.chunkId), [pdfChunkId]);
});

test("returns all matching chunks for empty filters", { skip: !enabled }, async () => {
  const result = await search({});
  assert.equal(result.results.length, 3);
});
