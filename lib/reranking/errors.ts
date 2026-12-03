export type RerankErrorCode =
  | "CONFIGURATION_ERROR"
  | "AUTH_FAILED"
  | "RATE_LIMITED"
  | "TIMEOUT"
  | "PROVIDER_UNAVAILABLE"
  | "INVALID_REQUEST"
  | "INVALID_RESPONSE"
  | "EMPTY_CANDIDATES"
  | "ABORTED"
  | "INTERNAL_ERROR";

export class RerankError extends Error {
  readonly code: RerankErrorCode;
  readonly retryable: boolean;

  constructor(code: RerankErrorCode, message: string, retryable = false) {
    super(message);
    this.name = "RerankError";
    this.code = code;
    this.retryable = retryable;
  }
}

export function toRerankError(error: unknown): RerankError {
  if (error instanceof RerankError) return error;
  return new RerankError("INTERNAL_ERROR", "Rerank operation failed", false);
}
