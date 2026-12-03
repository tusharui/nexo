export type QueryRewriteErrorCode =
  | "INVALID_QUERY"
  | "QUERY_TOO_LONG"
  | "CONFIGURATION_ERROR"
  | "EMPTY_RESPONSE"
  | "INVALID_JSON"
  | "INVALID_OUTPUT"
  | "RATE_LIMITED"
  | "TIMEOUT"
  | "GEMINI_ERROR"
  | "INTERNAL_ERROR";

export class QueryRewriteError extends Error {
  readonly code: QueryRewriteErrorCode;
  readonly retryable: boolean;

  constructor(code: QueryRewriteErrorCode, message: string, retryable = false) {
    super(message);
    this.name = "QueryRewriteError";
    this.code = code;
    this.retryable = retryable;
  }
}
