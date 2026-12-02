export type EmbeddingErrorCode =
  | "CONFIGURATION_ERROR"
  | "EMPTY_TEXT"
  | "EMPTY_INPUT"
  | "INVALID_VECTOR"
  | "DIMENSION_MISMATCH"
  | "BATCH_FAILED"
  | "RATE_LIMITED"
  | "API_ERROR"
  | "UNAUTHORIZED"
  | "NOT_FOUND"
  | "PERSISTENCE_FAILED"
  | "INTERNAL_ERROR";

export class EmbeddingError extends Error {
  readonly code: EmbeddingErrorCode;
  readonly retryable: boolean;

  constructor(code: EmbeddingErrorCode, message: string, retryable = true) {
    super(message);
    this.name = "EmbeddingError";
    this.code = code;
    this.retryable = retryable;
  }
}
