export type ExtractionErrorCode =
  | "UNSUPPORTED_FORMAT"
  | "EMPTY_FILE"
  | "CORRUPTED_FILE"
  | "PASSWORD_PROTECTED"
  | "NO_TEXT"
  | "TOO_LARGE"
  | "TIMEOUT"
  | "BLOB_FETCH_FAILED"
  | "UNAUTHORIZED"
  | "NOT_FOUND"
  | "PERSISTENCE_FAILED"
  | "INTERNAL_ERROR";

export class ExtractionError extends Error {
  readonly code: ExtractionErrorCode;
  readonly retryable: boolean;

  constructor(code: ExtractionErrorCode, message: string, retryable = true) {
    super(message);
    this.name = "ExtractionError";
    this.code = code;
    this.retryable = retryable;
  }
}
