import "dotenv/config";
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import {
  buildStorageKey,
  FileValidationError,
  getMaxUploadSizeBytes,
  validateUploadFile,
} from "@/lib/documents/file-validation";

const samples = [
  { filename: "report.pdf", mimeType: "application/pdf", expected: "application/pdf" },
  {
    filename: "notes.docx",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    expected: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  },
  { filename: "notes.txt", mimeType: "text/plain", expected: "text/plain" },
  { filename: "readme.md", mimeType: "text/markdown", expected: "text/markdown" },
];

test("accepts PDF, DOCX, TXT and Markdown files", () => {
  for (const sample of samples) {
    const result = validateUploadFile({
      filename: sample.filename,
      mimeType: sample.mimeType,
      size: 1024,
    });
    assert.equal(result.mimeType, sample.expected);
    assert.equal(result.originalFilename, sample.filename);
  }
});

test("rejects unsupported file formats", () => {
  assert.throws(
    () =>
      validateUploadFile({
        filename: "script.exe",
        mimeType: "application/octet-stream",
        size: 100,
      }),
    FileValidationError,
  );
});

test("rejects oversized files", () => {
  assert.throws(
    () =>
      validateUploadFile({
        filename: "large.pdf",
        mimeType: "application/pdf",
        size: getMaxUploadSizeBytes() + 1,
      }),
    (error: unknown) =>
      error instanceof FileValidationError && error.status === 413,
  );
});

test("rejects empty files", () => {
  assert.throws(
    () =>
      validateUploadFile({
        filename: "empty.txt",
        mimeType: "text/plain",
        size: 0,
      }),
    FileValidationError,
  );
});

test("rejects path traversal and invalid filenames", () => {
  for (const filename of ["../secret.pdf", "folder/report.pdf", "..pdf", "bad\u0000name.pdf"]) {
    assert.throws(
      () =>
        validateUploadFile({
          filename,
          mimeType: "application/pdf",
          size: 10,
        }),
      FileValidationError,
    );
  }
});

test("rejects mismatched MIME types", () => {
  assert.throws(
    () =>
      validateUploadFile({
        filename: "image.pdf",
        mimeType: "image/png",
        size: 100,
      }),
    FileValidationError,
  );
});

test("generates unique organization and document scoped storage keys", () => {
  const organizationId = randomUUID();
  const knowledgeBaseId = randomUUID();
  const documentId = randomUUID();
  const first = buildStorageKey({
    organizationId,
    knowledgeBaseId,
    documentId,
    extension: ".pdf",
  });
  const second = buildStorageKey({
    organizationId,
    knowledgeBaseId,
    documentId,
    extension: ".pdf",
  });

  assert.notEqual(first, second);
  assert.ok(first.startsWith(`organizations/${organizationId}/knowledge-bases/${knowledgeBaseId}/documents/${documentId}/`));
  assert.ok(first.endsWith(".pdf"));
});
