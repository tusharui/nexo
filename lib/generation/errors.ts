export type GenerationErrorCode =
  | "CONFIGURATION_ERROR"
  | "INVALID_INPUT"
  | "INVALID_REQUEST"
  | "UNAUTHORIZED"
  | "NOT_FOUND"
  | "EMPTY_RESPONSE"
  | "INVALID_JSON"
  | "RATE_LIMITED"
  | "TIMEOUT"
  | "GEMINI_ERROR"
  | "GROQ_ERROR"
  | "INTERNAL_ERROR";

export class GenerationError extends Error {
  readonly code: GenerationErrorCode;
  readonly retryable: boolean;

  constructor(code: GenerationErrorCode, message: string, retryable = true) {
    super(message);
    this.name = "GenerationError";
    this.code = code;
    this.retryable = retryable;
  }
}
