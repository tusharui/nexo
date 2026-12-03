import "dotenv/config";
import assert from "node:assert/strict";
import { test } from "node:test";
import { PermanentIngestionError } from "@/lib/ingestion/errors";
import {
  assertValidTransition,
  canStartAttempt,
  isActiveStatus,
  isDeletionStatus,
  isQueryableStatus,
  isTerminalStatus,
  isValidTransition,
} from "@/lib/ingestion/lifecycle";

test("accepts the full asynchronous ingestion path", () => {
  const path = [
    "UPLOADED",
    "QUEUED",
    "PROCESSING",
    "EXTRACTED",
    "CHUNKING",
    "CHUNKED",
    "EMBEDDING",
    "EMBEDDED",
    "INDEXING",
    "COMPLETED",
  ];
  for (let index = 1; index < path.length; index += 1) {
    assert.equal(isValidTransition(path[index - 1]!, path[index]!), true);
  }
});

test("rejects invalid and deletion-related transitions", () => {
  assert.equal(isValidTransition("COMPLETED", "EXTRACTED"), false);
  assert.equal(isValidTransition("DELETED", "QUEUED"), false);
  assert.equal(isValidTransition("DELETING", "PROCESSING"), false);
  assert.equal(isValidTransition("FAILED", "QUEUED"), true);
  assert.throws(
    () => assertValidTransition("DELETED", "PROCESSING"),
    PermanentIngestionError,
  );
});

test("classifies active, terminal, deletion and queryable states", () => {
  assert.equal(isActiveStatus("PROCESSING"), true);
  assert.equal(isActiveStatus("COMPLETED"), false);
  assert.equal(isTerminalStatus("FAILED"), true);
  assert.equal(isDeletionStatus("DELETING"), true);
  assert.equal(isQueryableStatus("INDEXED"), true);
  assert.equal(isQueryableStatus("QUEUED"), false);
  assert.equal(canStartAttempt("QUEUED"), true);
  assert.equal(canStartAttempt("DELETING"), false);
});
