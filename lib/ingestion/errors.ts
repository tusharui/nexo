import type { StageFailure } from "@/lib/ingestion/types";

export class InvalidStatusTransitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidStatusTransitionError";
  }
}

export class IngestionConflictError extends Error {
  constructor(message = "Document state changed concurrently") {
    super(message);
    this.name = "IngestionConflictError";
  }
}

export class RetryableIngestionError extends Error {
  readonly failure: StageFailure;

  constructor(failure: StageFailure) {
    super(failure.message);
    this.name = "RetryableIngestionError";
    this.failure = failure;
  }
}

export class PermanentIngestionError extends Error {
  readonly failure: StageFailure;

  constructor(code: string, message: string) {
    super(message);
    this.name = "PermanentIngestionError";
    this.failure = { code, message, retryable: false };
  }
}

const PERMANENT_CODES = new Set([
  "UNSUPPORTED_FORMAT",
  "EMPTY_FILE",
  "CORRUPTED_FILE",
  "PASSWORD_PROTECTED",
  "NO_TEXT",
  "TOO_LARGE",
  "EMPTY_TEXT",
  "NO_CHUNKS",
  "CHUNK_TOO_LARGE",
  "LIMIT_EXCEEDED",
  "INVALID_CHUNKS",
  "INVALID_CONFIG",
  "EXTRACTION_MISSING",
  "INVALID_VECTOR",
  "COLLECTION_INCOMPATIBLE",
  "UNAUTHORIZED",
  "NOT_FOUND",
  "INVALID_TRANSITION",
  "VALIDATION_ERROR",
  "FORBIDDEN",
]);

const RETRYABLE_CODES = new Set([
  "RATE_LIMITED",
  "TIMEOUT",
  "BLOB_FETCH_FAILED",
  "PERSISTENCE_FAILED",
  "API_ERROR",
  "BATCH_FAILED",
  "INTERNAL_ERROR",
  "SEARCH_FAILED",
]);

const TRANSIENT_PATTERN =
  /rate limit|429|timeout|timed out|unavailable|temporar|connection|network|fetch failed|socket|econnreset|eai_again|503|502|504|500|internal server/i;

export function classifyError(error: unknown): StageFailure {
  if (error instanceof RetryableIngestionError) return error.failure;
  if (error instanceof PermanentIngestionError) return error.failure;

  const candidate = error as {
    code?: unknown;
    retryable?: unknown;
    status?: unknown;
    response?: { status?: unknown; headers?: unknown };
    message?: unknown;
  } | null;

  const code = typeof candidate?.code === "string" ? candidate.code : "INTERNAL_ERROR";
  const status =
    typeof candidate?.status === "number"
      ? candidate.status
      : typeof candidate?.response?.status === "number"
        ? candidate.response.status
        : undefined;

  if (status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429) {
    return { code, message: errorMessage(error), retryable: false };
  }
  if (status === 408 || status === 429 || (status !== undefined && status >= 500)) {
    return { code, message: errorMessage(error), retryable: true };
  }

  if (PERMANENT_CODES.has(code)) {
    return { code, message: errorMessage(error), retryable: false };
  }
  if (RETRYABLE_CODES.has(code)) {
    return { code, message: errorMessage(error), retryable: true };
  }
  if (candidate?.retryable === false) {
    return { code, message: errorMessage(error), retryable: false };
  }

  if (candidate?.retryable === true) {
    return { code, message: errorMessage(error), retryable: true };
  }

  const message = errorMessage(error);
  return {
    code,
    message,
    retryable: TRANSIENT_PATTERN.test(message) && !/invalid|unsupported|corrupt|empty file/i.test(message),
  };
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message.slice(0, 500);
  if (typeof error === "string") return error.slice(0, 500);
  return "Ingestion failed";
}
