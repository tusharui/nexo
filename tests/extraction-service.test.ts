import "dotenv/config";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { AuthorizationError } from "@/lib/db/access";
import { StorageObjectNotFoundError } from "@/lib/documents/blob";
import { getMaxUploadSizeBytes } from "@/lib/documents/file-validation";
import {
  getDocumentExtractionForMember,
} from "@/lib/extraction/persistence";
import { extractDocument } from "@/lib/extraction/service";
import { corruptedFixture, pdfFixture } from "./fixtures/documents";

const suffix = randomUUID().slice(0, 8);
const owner = `user_owner_${suffix}`;
const member = `user_member_${suffix}`;
const outsider = `user_other_${suffix}`;

let organizationA!: { id: string };
let organizationB!: { id: string };
let knowledgeBaseA!: { id: string };
let successDocumentId = "";
let pdfReads = 0;
let pdfBytes: Uint8Array;

before(async () => {
  organizationA = await prisma.organization.create({
    data: { name: "Extraction Org A", slug: `extract-a-${suffix}` },
  });
  organizationB = await prisma.organization.create({
    data: { name: "Extraction Org B", slug: `extract-b-${suffix}` },
  });
  await prisma.membership.createMany({
    data: [
      { organizationId: organizationA.id, userId: owner, role: "OWNER" },
      { organizationId: organizationA.id, userId: member, role: "MEMBER" },
      { organizationId: organizationB.id, userId: outsider, role: "OWNER" },
    ],
  });
  knowledgeBaseA = await prisma.knowledgeBase.create({
    data: { organizationId: organizationA.id, name: "Extraction docs" },
  });
  pdfBytes = await pdfFixture(["Persisted extraction text"]);
});

after(async () => {
  await prisma.organization.deleteMany({
    where: { id: { in: [organizationA.id, organizationB.id] } },
  });
  await prisma.$disconnect();
});

async function createDocument(params: {
  filename: string;
  mimeType: string;
  bytes: Uint8Array;
  uploadedBy?: string;
  fileSize?: number;
}) {
  return prisma.document.create({
    data: {
      knowledgeBaseId: knowledgeBaseA.id,
      uploadedBy: params.uploadedBy ?? owner,
      name: params.filename,
      originalFilename: params.filename,
      mimeType: params.mimeType,
      fileSize: params.fileSize ?? params.bytes.byteLength,
      storageKey: `organizations/${organizationA.id}/documents/${randomUUID()}`,
      status: "PENDING",
    },
  });
}

test("successful extraction persists text, metadata and EXTRACTED status", async () => {
  const document = await createDocument({
    filename: "success.pdf",
    mimeType: "application/pdf",
    bytes: pdfBytes,
  });
  successDocumentId = document.id;

  const outcome = await extractDocument(document.id, {
    blob: {
      readBytes: async () => {
        pdfReads += 1;
        return pdfBytes;
      },
    },
  });

  assert.equal(outcome.outcome, "extracted");
  const extraction = await prisma.documentExtraction.findUnique({
    where: { documentId: document.id },
  });
  assert.ok(extraction);
  assert.match(extraction.text, /Persisted extraction text/);
  assert.equal(extraction.pageCount, 1);
  assert.ok(extraction.wordCount > 0);
  assert.equal(extraction.extractionMethod, "unpdf/pdfjs");
  assert.ok(
    extraction.metadata &&
      typeof extraction.metadata === "object" &&
      "extractionMethod" in extraction.metadata,
  );

  const stored = await prisma.document.findUnique({
    where: { id: document.id },
    select: { status: true, errorMessage: true },
  });
  assert.equal(stored?.status, "EXTRACTED");
  assert.equal(stored?.errorMessage, null);
});

test("retries are idempotent and skip already extracted documents", async () => {
  const beforeReads = pdfReads;
  const outcome = await extractDocument(successDocumentId, {
    blob: {
      readBytes: async () => {
        pdfReads += 1;
        return pdfBytes;
      },
    },
  });

  assert.deepEqual(outcome, {
    outcome: "skipped",
    documentId: successDocumentId,
    reason: "already_done",
  });
  assert.equal(pdfReads, beforeReads);
});

test("failed extraction sets FAILED status without persisting an extraction", async () => {
  const document = await createDocument({
    filename: "broken.pdf",
    mimeType: "application/pdf",
    bytes: corruptedFixture(),
  });

  const outcome = await extractDocument(document.id, {
    blob: { readBytes: async () => corruptedFixture() },
  });

  assert.equal(outcome.outcome, "failed");
  if (outcome.outcome === "failed") {
    assert.equal(outcome.error.code, "CORRUPTED_FILE");
  }
  const stored = await prisma.document.findUnique({
    where: { id: document.id },
    select: { status: true, errorMessage: true },
  });
  assert.equal(stored?.status, "FAILED");
  assert.ok(stored?.errorMessage);
  assert.equal(
    await prisma.documentExtraction.count({ where: { documentId: document.id } }),
    0,
  );
});

test("unauthorized extraction is refused before reading the blob", async () => {
  let reads = 0;
  const document = await createDocument({
    filename: "foreign.pdf",
    mimeType: "application/pdf",
    bytes: pdfBytes,
    uploadedBy: outsider,
  });

  const outcome = await extractDocument(document.id, {
    blob: {
      readBytes: async () => {
        reads += 1;
        return pdfBytes;
      },
    },
  });

  assert.equal(outcome.outcome, "failed");
  if (outcome.outcome === "failed") {
    assert.equal(outcome.error.code, "UNAUTHORIZED");
  }
  assert.equal(reads, 0);
  const stored = await prisma.document.findUnique({
    where: { id: document.id },
    select: { status: true },
  });
  assert.equal(stored?.status, "PENDING");
});

test("blob download failures produce a retryable failure", async () => {
  const document = await createDocument({
    filename: "missing.pdf",
    mimeType: "application/pdf",
    bytes: pdfBytes,
  });

  const outcome = await extractDocument(document.id, {
    blob: {
      readBytes: async () => {
        throw new StorageObjectNotFoundError();
      },
    },
  });

  assert.equal(outcome.outcome, "failed");
  if (outcome.outcome === "failed") {
    assert.equal(outcome.error.code, "BLOB_FETCH_FAILED");
  }
  const stored = await prisma.document.findUnique({
    where: { id: document.id },
    select: { status: true },
  });
  assert.equal(stored?.status, "FAILED");
});

test("blob read timeouts fail safely", async () => {
  const document = await createDocument({
    filename: "slow.pdf",
    mimeType: "application/pdf",
    bytes: pdfBytes,
  });

  const outcome = await extractDocument(document.id, {
    blob: { readBytes: () => new Promise<Uint8Array>(() => undefined) },
    timeoutMs: 20,
  });

  assert.equal(outcome.outcome, "failed");
  if (outcome.outcome === "failed") {
    assert.equal(outcome.error.code, "BLOB_FETCH_FAILED");
  }
  const stored = await prisma.document.findUnique({
    where: { id: document.id },
    select: { status: true },
  });
  assert.equal(stored?.status, "FAILED");
});

test("oversized documents are rejected before parsing", async () => {
  const document = await createDocument({
    filename: "oversized.pdf",
    mimeType: "application/pdf",
    bytes: pdfBytes,
    fileSize: getMaxUploadSizeBytes() + 1,
  });

  const outcome = await extractDocument(document.id, {
    blob: { readBytes: async () => pdfBytes },
  });

  assert.equal(outcome.outcome, "failed");
  if (outcome.outcome === "failed") {
    assert.equal(outcome.error.code, "TOO_LARGE");
  }
});

test("persistence failures keep the document retryable", async () => {
  const document = await createDocument({
    filename: "db-error.pdf",
    mimeType: "application/pdf",
    bytes: pdfBytes,
  });

  const outcome = await extractDocument(document.id, {
    blob: { readBytes: async () => pdfBytes },
    persist: async () => {
      throw new Error("write failed");
    },
  });

  assert.equal(outcome.outcome, "failed");
  if (outcome.outcome === "failed") {
    assert.equal(outcome.error.code, "INTERNAL_ERROR");
  }
  const stored = await prisma.document.findUnique({
    where: { id: document.id },
    select: { status: true },
  });
  assert.equal(stored?.status, "FAILED");
});

test("extraction records are only visible to authorized organization members", async () => {
  const visible = await getDocumentExtractionForMember(
    organizationA.id,
    member,
    successDocumentId,
  );
  assert.ok(visible?.extraction);
  assert.match(visible.extraction.text, /Persisted extraction text/);

  await assert.rejects(
    () =>
      getDocumentExtractionForMember(organizationA.id, outsider, successDocumentId),
    AuthorizationError,
  );
  assert.equal(
    await getDocumentExtractionForMember(organizationB.id, outsider, successDocumentId),
    null,
  );
});
