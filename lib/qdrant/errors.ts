export type QdrantErrorCode =
  | "CONFIGURATION_ERROR"
  | "COLLECTION_INCOMPATIBLE"
  | "INVALID_VECTOR"
  | "BATCH_FAILED"
  | "NOT_FOUND"
  | "UNAUTHORIZED"
  | "PERSISTENCE_FAILED"
  | "INTERNAL_ERROR";

export class QdrantError extends Error {
  readonly code: QdrantErrorCode;
  readonly retryable: boolean;

  constructor(code: QdrantErrorCode, message: string, retryable = true) {
    super(message);
    this.name = "QdrantError";
    this.code = code;
    this.retryable = retryable;
  }
}
