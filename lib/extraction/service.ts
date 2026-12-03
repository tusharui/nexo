import { requireMembership } from "@/lib/db/access";
import {
  StorageObjectNotFoundError,
  StorageObjectTooLargeError,
  vercelBlobGateway,
  type BlobGateway,
} from "@/lib/documents/blob";
import {
  FileValidationError,
  validateFileSignature,
  validateUploadFile,
} from "@/lib/documents/file-validation";
import { ExtractionError, type ExtractionErrorCode } from "@/lib/extraction/errors";
import {
  claimDocumentForExtraction,
  failExtraction,
  lookupDocumentForExtraction,
  persistExtraction,
} from "@/lib/extraction/persistence";
import { getParser } from "@/lib/extraction/registry";
import type { ExtractionResult } from "@/lib/extraction/types";
import { z } from "zod";

const DEFAULT_TIMEOUT_MS = 60_000;

export type ExtractionOutcome =
  | { outcome: "extracted"; documentId: string; result: ExtractionResult }
  | {
      outcome: "skipped";
      documentId: string;
      reason: "already_done" | "in_progress" | "not_found";
    }
  | {
      outcome: "failed";
      documentId: string;
      error: { code: ExtractionErrorCode; message: string };
    };

export interface ExtractionDeps {
  blob: Pick<BlobGateway, "readBytes">;
  lookup: typeof lookupDocumentForExtraction;
  claim: typeof claimDocumentForExtraction;
  persist: typeof persistExtraction;
  fail: typeof failExtraction;
  authorize: (organizationId: string, userId: string) => Promise<void>;
  timeoutMs: number;
}

const defaultDeps: ExtractionDeps = {
  blob: vercelBlobGateway,
  lookup: lookupDocumentForExtraction,
  claim: claimDocumentForExtraction,
  persist: persistExtraction,
  fail: failExtraction,
  authorize: async (organizationId, userId) => {
    await requireMembership(organizationId, userId);
  },
  timeoutMs: DEFAULT_TIMEOUT_MS,
};

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  code: ExtractionErrorCode,
  message: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new ExtractionError(code, message)), timeoutMs);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function toExtractionError(error: unknown): ExtractionError {
  if (error instanceof ExtractionError) return error;
  if (
    error instanceof StorageObjectNotFoundError ||
    error instanceof StorageObjectTooLargeError
  ) {
    return new ExtractionError(
      "BLOB_FETCH_FAILED",
      "Could not fetch the source document",
    );
  }
  if (error instanceof z.ZodError) {
    return new ExtractionError(
      "UNSUPPORTED_FORMAT",
      "Document metadata is invalid",
      false,
    );
  }
  if (error instanceof FileValidationError) {
    const code: ExtractionErrorCode =
      error.status === 413
        ? "TOO_LARGE"
        : /empty/i.test(error.message)
          ? "EMPTY_FILE"
          : "UNSUPPORTED_FORMAT";
    return new ExtractionError(code, error.message, false);
  }
  return new ExtractionError(
    "INTERNAL_ERROR",
    "Document extraction failed",
  );
}

export async function extractDocument(
  documentId: string,
  overrides: Partial<ExtractionDeps> = {},
): Promise<ExtractionOutcome> {
  const deps: ExtractionDeps = { ...defaultDeps, ...overrides };
  const target = await deps.lookup(documentId);
  if (!target) {
    return { outcome: "skipped", documentId, reason: "not_found" };
  }

  try {
    await deps.authorize(target.organizationId, target.uploadedBy);
  } catch {
    return {
      outcome: "failed",
      documentId,
      error: {
        code: "UNAUTHORIZED",
        message: "Not authorized to extract this document",
      },
    };
  }

  let claim;
  try {
    claim = await deps.claim(documentId);
  } catch {
    return {
      outcome: "failed",
      documentId,
      error: {
        code: "PERSISTENCE_FAILED",
        message: "Could not start document processing",
      },
    };
  }

  if (claim.outcome !== "claimed") {
    return { outcome: "skipped", documentId, reason: claim.outcome };
  }

  const document = claim.document;
  let extractionError: ExtractionError | undefined;

  try {
    validateUploadFile({
      filename: document.originalFilename,
      mimeType: document.mimeType,
      size: Number(document.fileSize),
    });

    const bytes = await withTimeout(
      deps.blob.readBytes(document.storageKey),
      deps.timeoutMs,
      "BLOB_FETCH_FAILED",
      "Timed out while fetching the source document",
    );

    if (bytes.byteLength !== Number(document.fileSize)) {
      throw new ExtractionError(
        "CORRUPTED_FILE",
        "Stored file size does not match document metadata",
        false,
      );
    }

    const expected = document.originalFilename
      .slice(document.originalFilename.lastIndexOf("."))
      .toLowerCase();
    try {
      validateFileSignature(new Uint8Array(bytes), expected as never);
    } catch (error) {
      if (error instanceof FileValidationError) {
        throw new ExtractionError(
          "CORRUPTED_FILE",
          "Stored file contents do not match its declared format",
          false,
        );
      }
      throw error;
    }

    const parser = getParser(document.originalFilename);
    const result = await withTimeout(
      parser.parse({
        bytes: new Uint8Array(bytes),
        filename: document.originalFilename,
        mimeType: document.mimeType,
        fileSize: Number(document.fileSize),
      }),
      deps.timeoutMs,
      "TIMEOUT",
      "Document extraction timed out",
    );

    const current = await deps.lookup(document.id);
    if (!current || current.status === "DELETING" || current.status === "DELETED") {
      return {
        outcome: "failed",
        documentId,
        error: { code: "INTERNAL_ERROR", message: "Document deletion started during extraction" },
      };
    }

    await deps.persist(document.id, result);
    return { outcome: "extracted", documentId: document.id, result };
  } catch (error) {
    extractionError = toExtractionError(error);
  }

  try {
    await deps.fail(document.id, extractionError.message);
  } catch {
    return {
      outcome: "failed",
      documentId,
      error: {
        code: "PERSISTENCE_FAILED",
        message: "Extraction failed and the failure could not be recorded",
      },
    };
  }

  return {
    outcome: "failed",
    documentId,
    error: {
      code: extractionError.code,
      message: extractionError.message,
    },
  };
}
