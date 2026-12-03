import { z } from "zod";

export class RateLimitError extends Error {
  readonly retryAfterMs: number;
  readonly code = "RATE_LIMITED";

  constructor(message = "Too many requests. Please try again shortly.", retryAfterMs = 60_000) {
    super(message);
    this.name = "RateLimitError";
    this.retryAfterMs = retryAfterMs;
  }
}

const configSchema = z.object({
  NEXO_UPLOAD_RATE_LIMIT: z.coerce.number().int().positive().default(10),
  NEXO_UPLOAD_RATE_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  NEXO_QUERY_RATE_LIMIT: z.coerce.number().int().positive().default(30),
  NEXO_QUERY_RATE_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
});

export interface RateLimitConfig {
  NEXO_UPLOAD_RATE_LIMIT: number;
  NEXO_UPLOAD_RATE_WINDOW_MS: number;
  NEXO_QUERY_RATE_LIMIT: number;
  NEXO_QUERY_RATE_WINDOW_MS: number;
}

export function resolveRateLimitConfig(
  env: Record<string, string | undefined> = process.env,
): RateLimitConfig {
  return configSchema.parse(env);
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
}

const windows = new Map<string, number[]>();

export function consumeRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  now = Date.now(),
): RateLimitResult {
  const recent = (windows.get(key) ?? []).filter(
    (timestamp) => now - timestamp < windowMs,
  );

  if (recent.length >= limit) {
    windows.set(key, recent);
    const retryAfterMs = Math.max(1, windowMs - (now - (recent[0] ?? now)));
    return { allowed: false, remaining: 0, retryAfterMs };
  }

  recent.push(now);
  windows.set(key, recent);

  if (windows.size > 5000) {
    for (const [entry, timestamps] of windows) {
      if (timestamps.every((timestamp) => now - timestamp >= windowMs)) {
        windows.delete(entry);
      }
    }
  }

  return {
    allowed: true,
    remaining: Math.max(0, limit - recent.length),
    retryAfterMs: 0,
  };
}

export function enforceRateLimit(
  key: string,
  limit: number,
  windowMs: number,
): void {
  const result = consumeRateLimit(key, limit, windowMs);
  if (!result.allowed) {
    throw new RateLimitError(undefined, result.retryAfterMs);
  }
}

export function enforceUploadRateLimit(userId: string): void {
  const config = resolveRateLimitConfig();
  enforceRateLimit(
    `upload:${userId}`,
    config.NEXO_UPLOAD_RATE_LIMIT,
    config.NEXO_UPLOAD_RATE_WINDOW_MS,
  );
}

export function enforceQueryRateLimit(key: string): void {
  const config = resolveRateLimitConfig();
  enforceRateLimit(
    `query:${key}`,
    config.NEXO_QUERY_RATE_LIMIT,
    config.NEXO_QUERY_RATE_WINDOW_MS,
  );
}

export function clearRateLimits(): void {
  windows.clear();
}
