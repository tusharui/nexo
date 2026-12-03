import { z } from "zod";

export class RequestTooLargeError extends Error {
  readonly status = 413;
  readonly code = "REQUEST_TOO_LARGE";

  constructor() {
    super("Request body is too large");
    this.name = "RequestTooLargeError";
  }
}

export class InvalidJsonError extends Error {
  readonly status = 400;
  readonly code = "VALIDATION_ERROR";

  constructor() {
    super("Invalid JSON body");
    this.name = "InvalidJsonError";
  }
}

export const requestLimitSchema = z.object({
  NEXO_MAX_JSON_BODY_BYTES: z.coerce.number().int().positive().max(2_000_000).default(65_536),
});

export function resolveRequestLimit(env: Record<string, string | undefined> = process.env): number {
  return requestLimitSchema.parse(env).NEXO_MAX_JSON_BODY_BYTES;
}

export async function readJsonWithLimit(
  request: Request,
  maxBytes = resolveRequestLimit(),
): Promise<unknown> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new RequestTooLargeError();
  }
  const text = await request.text();
  if (Buffer.byteLength(text, "utf8") > maxBytes) {
    throw new RequestTooLargeError();
  }
  if (text.trim().length === 0) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new InvalidJsonError();
  }
}
