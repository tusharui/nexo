import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
} from "@/lib/db/access";
import {
  StorageConfigurationError,
  StorageObjectNotFoundError,
} from "@/lib/documents/blob";
import { FileValidationError } from "@/lib/documents/file-validation";
import { DocumentCleanupError } from "@/lib/documents/service";
import { RetrievalError } from "@/lib/retrieval/errors";
import { GenerationError } from "@/lib/generation/errors";
import { RateLimitError } from "@/lib/rate-limit";
import { QueryProcessingError } from "@/lib/query/processing";
import {
  InvalidJsonError,
  RequestTooLargeError,
} from "@/lib/security/request";

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code = "BAD_REQUEST") {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
  }
}

export async function requireUserId(): Promise<string> {
  const { userId } = await auth();
  if (!userId) {
    throw new HttpError("Authentication required", 401, "UNAUTHENTICATED");
  }
  return userId;
}

export function parseRequest<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new HttpError("Invalid request", 400, "VALIDATION_ERROR");
  }
  return result.data;
}

export function apiErrorResponse(error: unknown): NextResponse {
  if (error instanceof HttpError) {
    return NextResponse.json(
      { error: { code: error.code, message: error.message } },
      { status: error.status },
    );
  }

  if (error instanceof RequestTooLargeError || error instanceof InvalidJsonError) {
    return NextResponse.json(
      { error: { code: error.code, message: error.message } },
      { status: error.status },
    );
  }

  if (error instanceof QueryProcessingError) {
    return NextResponse.json(
      { error: { code: error.code, message: error.message } },
      { status: error.status },
    );
  }

  if (error instanceof z.ZodError) {
    return NextResponse.json(
      { error: { code: "VALIDATION_ERROR", message: "Invalid request" } },
      { status: 400 },
    );
  }

  if (error instanceof FileValidationError) {
    return NextResponse.json(
      { error: { code: "INVALID_FILE", message: error.message } },
      { status: error.status },
    );
  }

  if (error instanceof AuthorizationError) {
    return NextResponse.json(
      { error: { code: "FORBIDDEN", message: error.message } },
      { status: 403 },
    );
  }

  if (error instanceof NotFoundError || error instanceof StorageObjectNotFoundError) {
    return NextResponse.json(
      { error: { code: "NOT_FOUND", message: error.message } },
      { status: 404 },
    );
  }

  if (error instanceof ConflictError) {
    return NextResponse.json(
      { error: { code: "CONFLICT", message: error.message } },
      { status: 409 },
    );
  }

  if (error instanceof DocumentCleanupError) {
    return NextResponse.json(
      { error: { code: "CLEANUP_FAILED", message: error.message } },
      { status: 409 },
    );
  }

  if (error instanceof RateLimitError) {
    return NextResponse.json(
      { error: { code: error.code, message: error.message } },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(error.retryAfterMs / 1000)) },
      },
    );
  }

  if (error instanceof RetrievalError) {
    const status =
      error.code === "ABORTED"
        ? 499
        : error.code === "INVALID_QUERY" || error.code === "INVALID_CONFIG" || error.code === "INVALID_FILTER"
          ? 400
        : error.code === "UNAUTHORIZED"
          ? 403
          : error.code === "NOT_FOUND" || error.code === "CONTENT_MISSING"
            ? 404
            : error.code === "EMBEDDING_FAILED" || error.code === "SEARCH_FAILED"
              ? 502
              : 500;
    return NextResponse.json(
      { error: { code: error.code, message: error.message } },
      { status },
    );
  }

  if (error instanceof GenerationError) {
    const status =
      error.code === "INVALID_INPUT"
        ? 400
        : error.code === "UNAUTHORIZED"
          ? 403
          : error.code === "NOT_FOUND"
            ? 404
            : error.code === "RATE_LIMITED"
              ? 429
              : error.code === "TIMEOUT"
                ? 504
                : 502;
    return NextResponse.json(
      { error: { code: error.code, message: error.message } },
      { status },
    );
  }

  if (error instanceof StorageConfigurationError) {
    return NextResponse.json(
      { error: { code: "STORAGE_UNAVAILABLE", message: "Storage is not configured" } },
      { status: 500 },
    );
  }

  console.error(
    "Unhandled API error:",
    error instanceof Error ? error.message : "Unknown error",
  );
  return NextResponse.json(
    { error: { code: "INTERNAL_ERROR", message: "Internal server error" } },
    { status: 500 },
  );
}
