export type RetrievalErrorCode =
  | "INVALID_QUERY"
  | "INVALID_CONFIG"
  | "INVALID_FILTER"
  | "UNAUTHORIZED"
  | "NOT_FOUND"
  | "EMBEDDING_FAILED"
  | "SEARCH_FAILED"
  | "CONTENT_MISSING"
  | "ABORTED"
  | "INTERNAL_ERROR";

export class RetrievalError extends Error {
  readonly code: RetrievalErrorCode;
  readonly retryable: boolean;

  constructor(code: RetrievalErrorCode, message: string, retryable = true) {
    super(message);
    this.name = "RetrievalError";
    this.code = code;
    this.retryable = retryable;
  }
}
