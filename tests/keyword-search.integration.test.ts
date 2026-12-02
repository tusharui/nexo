import "dotenv/config";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { searchKeywordChunks } from "@/lib/retrieval/keyword";

const enabled = process.env.NEXO_RUN_DB_TESTS === "1";
const suffix = randomUUID().slice(0, 8);
let orgA = "";
let orgB = "";
let kbA = "";
let kbB = "";
let docA = "";
let docB = "";
let docBOrgB = "";
let exactChunk = "";
let phraseChunk = "";
let bulkDoc = "";
let outsiderChunk = "";

before(async () => {
  if (!enabled) return;
  orgA = randomUUID();
  orgB = randomUUID();
  kbA = randomUUID();
  kbB = randomUUID();
  docA = randomUUID();
  docB = randomUUID();
  docBOrgB = randomUUID();
  bulkDoc = randomUUID();
  exactChunk = randomUUID();
  phraseChunk = randomUUID();
  outsiderChunk = randomUUID();

  await prisma.organization.createMany({
    data: [
      { id: orgA, name: "Keyword Org A", slug: `kw-a-${suffix}` },
      { id: orgB, name: "Keyword Org B", slug: `kw-b-${suffix}` },
    ],
  });
  await prisma.knowledgeBase.createMany({
    data: [
      { id: kbA, organizationId: orgA, name: "Keyword docs A" },
      { id: kbB, organizationId: orgB, name: "Keyword docs B" },
    ],
  });
  await prisma.document.createMany({
    data: [
      {
        id: docA,
        knowledgeBaseId: kbA,
        uploadedBy: "integration-user",
        name: "troubleshooting.md",
        originalFilename: "troubleshooting.md",
        mimeType: "text/markdown",
        fileSize: 1024,
        storageKey: `integration/${suffix}/a`,
        status: "COMPLETED",
      },
      {
        id: docB,
        knowledgeBaseId: kbA,
        uploadedBy: "integration-user",
        name: "other.md",
        originalFilename: "other.md",
        mimeType: "text/markdown",
        fileSize: 1024,
        storageKey: `integration/${suffix}/b`,
        status: "COMPLETED",
      },
      {
        id: docBOrgB,
        knowledgeBaseId: kbB,
        uploadedBy: "integration-user",
        name: "outsider.md",
        originalFilename: "outsider.md",
        mimeType: "text/markdown",
        fileSize: 1024,
        storageKey: `integration/${suffix}/outsider`,
        status: "COMPLETED",
      },
      {
        id: bulkDoc,
        knowledgeBaseId: kbA,
        uploadedBy: "integration-user",
        name: "bulk.md",
        originalFilename: "bulk.md",
        mimeType: "text/markdown",
        fileSize: 1024,
        storageKey: `integration/${suffix}/bulk`,
        status: "COMPLETED",
      },
    ],
  });
  await prisma.documentChunk.createMany({
    data: [
      {
        id: exactChunk,
        documentId: docA,
        chunkIndex: 0,
        content: "The vector pipeline returns ERR_QDRANT_TIMEOUT when the collection is unreachable.",
        tokenCount: 20,
        pageNumber: 7,
        metadata: { sectionHeading: "Troubleshooting" },
      },
      {
        id: phraseChunk,
        documentId: docA,
        chunkIndex: 1,
        content: "Use websearch_to_tsquery for keyword search in PostgreSQL full text search.",
        tokenCount: 20,
        metadata: { sectionHeading: "Keyword search" },
      },
      {
        id: randomUUID(),
        documentId: docB,
        chunkIndex: 0,
        content: "Billing invoices are issued on the first day of each month.",
        tokenCount: 20,
      },
      {
        id: outsiderChunk,
        documentId: docBOrgB,
        chunkIndex: 0,
        content: "The vector pipeline returns ERR_QDRANT_TIMEOUT for another tenant.",
        tokenCount: 20,
      },
      ...Array.from({ length: 120 }, (_, index) => ({
        id: randomUUID(),
        documentId: bulkDoc,
        chunkIndex: index,
        content: `Recurring onboarding note number ${index} about qdrant collection maintenance.`,
        tokenCount: 20,
      })),
    ],
  });
});

after(async () => {
  if (!enabled) return;
  await prisma.organization.deleteMany({ where: { id: { in: [orgA, orgB] } } });
  await prisma.$disconnect();
});

const search = (
  query: string,
  options: { limit?: number; documentId?: string; language?: "english" | "simple" } = {},
) =>
  searchKeywordChunks({
    organizationId: orgA,
    knowledgeBaseId: kbA,
    query,
    limit: options.limit ?? 5,
    documentId: options.documentId,
    language: options.language,
  });

test("finds exact technical identifiers", { skip: !enabled }, async () => {
  const response = await search("ERR_QDRANT_TIMEOUT");
  assert.ok(response.results.some((chunk) => chunk.chunkId === exactChunk));
});

test("finds exact technical function names", { skip: !enabled }, async () => {
  const response = await search("websearch_to_tsquery");
  assert.ok(response.results.some((chunk) => chunk.chunkId === phraseChunk));
});

test("supports exact phrases and the simple configuration", { skip: !enabled }, async () => {
  const response = await search('"collection is unreachable"', { language: "simple" });
  assert.ok(response.results.some((chunk) => chunk.chunkId === exactChunk));
});

test("returns no results for unmatched terms", { skip: !enabled }, async () => {
  const response = await search("zzzznomatchtermxyz");
  assert.deepEqual(response.results, []);
});

test("applies document filters inside SQL", { skip: !enabled }, async () => {
  const response = await search("billing invoices", { documentId: docB });
  assert.ok(response.results.length > 0);
  assert.ok(response.results.every((chunk) => chunk.documentId === docB));
});

test("never returns chunks from another organization", { skip: !enabled }, async () => {
  const response = await search("ERR_QDRANT_TIMEOUT");
  assert.ok(!response.results.some((chunk) => chunk.chunkId === outsiderChunk));
  assert.ok(response.results.every((chunk) => chunk.organizationId === orgA));
});

test("keeps large collections bounded by the requested limit", { skip: !enabled }, async () => {
  const response = await search("qdrant collection maintenance", { limit: 5 });
  assert.equal(response.results.length, 5);
  assert.ok(response.results.every((chunk) => chunk.documentId === bulkDoc));
});
