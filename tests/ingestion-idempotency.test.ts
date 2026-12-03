import "dotenv/config";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildIngestionEventId,
  buildJobId,
  hashBytes,
  toStableChunkId,
  toStablePointId,
} from "@/lib/ingestion/ids";

const documentId = "11111111-1111-4111-8111-111111111111";

test("derives stable job and event identifiers", () => {
  assert.equal(buildJobId(documentId), `ingest-${documentId}`);
  const first = buildIngestionEventId(documentId, "abcdef1234567890");
  const second = buildIngestionEventId(documentId, "abcdef1234567890");
  assert.equal(first, second);
  assert.notEqual(first, buildIngestionEventId(documentId, "9999999999999999"));
});

test("derives stable content hashes from bytes", () => {
  const bytes = new TextEncoder().encode("identical content");
  assert.equal(hashBytes(bytes), hashBytes(new TextEncoder().encode("identical content")));
  assert.notEqual(hashBytes(bytes), hashBytes(new TextEncoder().encode("other content")));
});

test("derives deterministic chunk and point identifiers", () => {
  const first = toStableChunkId(documentId, 0, "chunk text");
  const second = toStableChunkId(documentId, 0, "chunk text");
  assert.equal(first, second);
  assert.notEqual(first, toStableChunkId(documentId, 1, "chunk text"));
  assert.notEqual(first, toStableChunkId(documentId, 0, "changed text"));
  assert.match(first, /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(toStablePointId(first), first.toLowerCase());
  assert.equal(toStablePointId(first), toStablePointId(second));
});
