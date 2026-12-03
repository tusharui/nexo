export interface RetryOptions {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  retryIf?: (error: unknown) => boolean;
  onRetry?: (details: RetryDetails) => void | Promise<void>;
  sleep?: (ms: number) => Promise<void>;
}

export interface RetryDetails {
  attempt: number;
  delayMs: number;
  error: unknown;
  source: "backoff" | "provider";
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

function readHeader(error: unknown, name: string): string | null {
  const candidate = error as {
    response?: { headers?: { get?: (key: string) => string | null } };
    headers?: { get?: (key: string) => string | null };
  } | null;
  const get =
    candidate?.response?.headers?.get ??
    candidate?.headers?.get ??
    null;
  if (!get) return null;
  try {
    return get.call(candidate?.response?.headers ?? candidate?.headers, name);
  } catch {
    return null;
  }
}

export function providerRetryDelayMs(error: unknown, now = Date.now()): number | null {
  const milliseconds = readHeader(error, "retry-after-ms");
  if (milliseconds) {
    const value = Number(milliseconds);
    if (Number.isFinite(value) && value >= 0) return Math.max(0, Math.floor(value));
  }

  const seconds = readHeader(error, "retry-after");
  if (!seconds) return null;
  const numeric = Number(seconds);
  if (Number.isFinite(numeric)) {
    return Math.max(0, Math.floor(numeric * 1000));
  }
  const timestamp = Date.parse(seconds);
  if (Number.isFinite(timestamp)) {
    return Math.max(0, timestamp - now);
  }
  return null;
}

export function backoffDelayMs(
  attempt: number,
  baseDelayMs: number,
  maxDelayMs: number,
): number {
  const exponent = Math.max(0, attempt - 1);
  const base = baseDelayMs * 2 ** exponent;
  const jitter = 0.75 + Math.random() * 0.5;
  return Math.max(0, Math.min(Math.floor(base * jitter), maxDelayMs));
}

export async function withExponentialBackoff<T>(
  operation: () => Promise<T>,
  options: RetryOptions,
): Promise<T> {
  const sleep = options.sleep ?? defaultSleep;
  const maxAttempts = Math.max(1, options.maxAttempts);

  for (let attempt = 1; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      const retryable = options.retryIf?.(error) ?? true;
      if (!retryable || attempt >= maxAttempts) throw error;

      const providerDelay = providerRetryDelayMs(error);
      const delayMs =
        providerDelay !== null
          ? Math.min(providerDelay, options.maxDelayMs)
          : backoffDelayMs(attempt, options.baseDelayMs, options.maxDelayMs);

      await options.onRetry?.({
        attempt,
        delayMs,
        error,
        source: providerDelay !== null ? "provider" : "backoff",
      });
      await sleep(delayMs);
    }
  }
}
