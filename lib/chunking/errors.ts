export type ChunkingErrorCode =
  | "EMPTY_TEXT"
  | "NO_CHUNKS"
  | "CHUNK_TOO_LARGE"
  | "LIMIT_EXCEEDED"
  | "INVALID_CHUNKS"
  | "INVALID_CONFIG"
  | "EXTRACTION_MISSING"
  | "PERSISTENCE_FAILED"
  | "UNAUTHORIZED"
  | "NOT_FOUND"
  | "INTERNAL_ERROR";

export class ChunkingError extends Error {
  readonly code: ChunkingErrorCode;
  readonly retryable: boolean;

  constructor(code: ChunkingErrorCode, message: string, retryable = true) {
    super(message);
    this.name = "ChunkingError";
    this.code = code;
    this.retryable = retryable;
  }
}
