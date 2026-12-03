import { randomUUID } from "node:crypto";

const SENSITIVE_KEY = /api[_-]?key|token|secret|authorization|password|cookie|content/i;

export function createCorrelationId(prefix = "req"): string {
  return `${prefix}_${randomUUID()}`;
}

export function redactSensitive(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => redactSensitive(entry));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, entry]) => [
        key,
        SENSITIVE_KEY.test(key) ? "[REDACTED]" : redactSensitive(entry),
      ]),
    );
  }
  if (typeof value === "string" && value.length > 500) {
    return `${value.slice(0, 500)}...`;
  }
  return value;
}

export function logStructured(
  event: string,
  fields: Record<string, unknown> = {},
): void {
  console.log(
    JSON.stringify({
      event,
      ...(redactSensitive(fields) as Record<string, unknown>),
      timestamp: new Date().toISOString(),
    }),
  );
}
