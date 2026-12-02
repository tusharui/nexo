import assert from "node:assert/strict";
import { test } from "node:test";
import { buildQdrantPayload } from "@/lib/qdrant/payload";
import { toQdrantPointId } from "@/lib/qdrant/ids";

test("reuses valid UUID chunk IDs as Qdrant point IDs", () => {
  const id = "11111111-2222-4333-8444-555555555555";
  assert.equal(toQdrantPointId(id), id);
});

test("generates deterministic UUIDs for non-UUID chunk IDs", () => {
  const first = toQdrantPointId("chunk-42");
  const second = toQdrantPointId("chunk-42");
  assert.equal(first, second);
  assert.match(first, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.notEqual(first, toQdrantPointId("chunk-43"));
});

test("builds tenant and source metadata without document content", () => {
  const payload = buildQdrantPayload({
    organizationId: "org-1",
    knowledgeBaseId: "kb-1",
    documentId: "doc-1",
    chunkId: "chunk-1",
    chunkIndex: 3,
    filename: "manual.pdf",
    pageNumber: 7,
    sectionHeading: "Methods",
    contentHash: "abc123",
    metadata: { startChar: 10, endChar: 20, characterCount: 10, sectionHeading: "Methods" },
  });

  assert.equal(payload.organizationId, "org-1");
  assert.equal(payload.knowledgeBaseId, "kb-1");
  assert.equal(payload.documentId, "doc-1");
  assert.equal(payload.chunkId, "chunk-1");
  assert.equal(payload.chunkIndex, 3);
  assert.equal(payload.pageNumber, 7);
  assert.equal(payload.sectionHeading, "Methods");
  assert.equal(payload.contentHash, "abc123");
  assert.equal(payload.startChar, 10);
  assert.equal(payload.endChar, 20);
  assert.equal(payload.characterCount, 10);
  assert.ok(!("content" in payload));
});
