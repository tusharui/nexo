export function isRetryableQdrantError(error: unknown): boolean {
  const candidate = error as {
    status?: unknown;
    response?: { status?: unknown };
    message?: unknown;
  };
  const status =
    typeof candidate?.status === "number"
      ? candidate.status
      : typeof candidate?.response?.status === "number"
        ? candidate.response.status
        : undefined;
  if (status !== undefined) {
    return [408, 429, 500, 502, 503, 504].includes(status);
  }
  const message = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return /rate limit|429|timeout|timed out|unavailable|internal server|fetch failed|network/.test(
    message,
  );
}

export async function runWithRetry<T>(
  operation: () => Promise<T>,
  maxRetries: number,
  retryDelayMs: number,
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await operation();
    } catch (error) {
      if (!isRetryableQdrantError(error) || attempt >= maxRetries) throw error;
      attempt += 1;
      const baseDelay = retryDelayMs * 2 ** (attempt - 1);
      const jitter = 0.75 + Math.random() * 0.5;
      const delay = Math.min(baseDelay * jitter, 30_000);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}
