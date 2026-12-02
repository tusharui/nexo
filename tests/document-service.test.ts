import "dotenv/config";
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import {
  authorizeUpload,
  deleteDocument,
  DocumentCleanupError,
  type DocumentDeletionDeps,
  type UploadAuthorizationDeps,
} from "@/lib/documents/service";

function uploadParams(filename: string, size = 1024) {
  return {
    organizationId: randomUUID(),
    knowledgeBaseId: randomUUID(),
    userId: `user_${randomUUID().slice(0, 8)}`,
    file: {
      filename,
      mimeType: filename.endsWith(".pdf") ? "application/pdf" : "text/plain",
      size,
    },
  };
}

test("authorizes an upload and creates a PENDING document", async () => {
  const created: string[] = [];
  let rateCalls = 0;
  const deps: UploadAuthorizationDeps = {
    createDocument: async (_organizationId, _userId, input) => {
      created.push(input.storageKey);
      return { id: input.id ?? "", storageKey: input.storageKey };
    },
    rateLimiter: () => {
      rateCalls += 1;
    },
  };

  const result = await authorizeUpload(uploadParams("report.pdf"), deps);

  assert.equal(rateCalls, 1);
  assert.equal(created.length, 1);
  assert.equal(result.documentId, created[0].split("/")[5]);
  assert.ok(result.pathname.startsWith("organizations/"));
  assert.ok(result.pathname.endsWith(".pdf"));
  assert.equal(result.mimeType, "application/pdf");
});

test("rejects unsupported, oversized and empty uploads before creating records", async () => {
  let createCalls = 0;
  const deps: UploadAuthorizationDeps = {
    createDocument: async () => {
      createCalls += 1;
      return { id: "", storageKey: "" };
    },
    rateLimiter: () => undefined,
  };

  await assert.rejects(() => authorizeUpload(uploadParams("virus.exe"), deps));
  await assert.rejects(() => authorizeUpload(uploadParams("big.pdf", 11 * 1024 * 1024), deps));
  await assert.rejects(() => authorizeUpload(uploadParams("empty.txt", 0), deps));
  assert.equal(createCalls, 0);
});

test("duplicate filenames produce different non-guessable storage keys", async () => {
  const keys: string[] = [];
  const deps: UploadAuthorizationDeps = {
    createDocument: async (_organizationId, _userId, input) => {
      keys.push(input.storageKey);
      return { id: input.id ?? "", storageKey: input.storageKey };
    },
    rateLimiter: () => undefined,
  };

  const params = uploadParams("same-name.pdf");
  await authorizeUpload(params, deps);
  await authorizeUpload(params, deps);

  assert.equal(keys.length, 2);
  assert.notEqual(keys[0], keys[1]);
});

test("deletes blob before the database record", async () => {
  const calls: string[] = [];
  const deps: DocumentDeletionDeps = {
    getDocument: async () => ({ id: "doc-1", storageKey: "path-1" }),
    deleteRecord: async () => {
      calls.push("db");
    },
    markCleanupFailed: async () => {
      calls.push("mark");
    },
    blob: {
      delete: async () => {
        calls.push("blob");
      },
    },
  };

  await deleteDocument("org", "user", "doc-1", deps);
  assert.deepEqual(calls, ["blob", "db"]);
});

test("keeps the database record when blob deletion fails", async () => {
  let marked = "";
  let deleted = false;
  const deps: DocumentDeletionDeps = {
    getDocument: async () => ({ id: "doc-2", storageKey: "path-2" }),
    deleteRecord: async () => {
      deleted = true;
    },
    markCleanupFailed: async (_organizationId, _userId, _documentId, reason) => {
      marked = reason;
    },
    blob: {
      delete: async () => {
        throw new Error("blob service unavailable");
      },
    },
  };

  await assert.rejects(
    () => deleteDocument("org", "user", "doc-2", deps),
    DocumentCleanupError,
  );
  assert.equal(deleted, false);
  assert.ok(marked.includes("blob service unavailable"));
});

test("records cleanup failure when database deletion fails", async () => {
  let marked = "";
  let blobPath = "";
  const deps: DocumentDeletionDeps = {
    getDocument: async () => ({ id: "doc-3", storageKey: "path-3" }),
    deleteRecord: async () => {
      throw new Error("database unavailable");
    },
    markCleanupFailed: async (_organizationId, _userId, _documentId, reason) => {
      marked = reason;
    },
    blob: {
      delete: async (path) => {
        blobPath = path;
      },
    },
  };

  await assert.rejects(() => deleteDocument("org", "user", "doc-3", deps));
  assert.equal(blobPath, "path-3");
  assert.ok(marked.includes("database unavailable"));
});
