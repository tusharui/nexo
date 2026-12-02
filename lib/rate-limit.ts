export class RateLimitError extends Error {
  constructor() {
    super("Too many upload requests. Please try again shortly.");
    this.name = "RateLimitError";
  }
}

const windows = new Map<string, number[]>();

export function enforceRateLimit(
  key: string,
  limit: number,
  windowMs: number,
): void {
  const now = Date.now();
  const recent = (windows.get(key) ?? []).filter(
    (timestamp) => now - timestamp < windowMs,
  );

  if (recent.length >= limit) {
    windows.set(key, recent);
    throw new RateLimitError();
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
}
