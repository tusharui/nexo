import { PermanentIngestionError } from "@/lib/ingestion/errors";

export const UPLOADED_STATUSES = ["PENDING", "UPLOADED"] as const;
export const QUEUED_STATUSES = ["QUEUED", "RETRYING"] as const;
export const ACTIVE_STATUSES = [
  "PENDING",
  "UPLOADED",
  "QUEUED",
  "RETRYING",
  "PROCESSING",
  "EXTRACTED",
  "CHUNKING",
  "CHUNKED",
  "EMBEDDING",
  "EMBEDDED",
  "INDEXING",
  "INDEXED",
] as const;
export const TERMINAL_STATUSES = ["COMPLETED", "FAILED", "DELETED"] as const;
export const DELETION_STATUSES = ["DELETING", "DELETED"] as const;
export const QUERYABLE_STATUSES = ["INDEXED", "COMPLETED"] as const;

const TRANSITIONS: Record<string, readonly string[]> = {
  PENDING: ["UPLOADED", "QUEUED", "PROCESSING", "FAILED", "DELETING"],
  UPLOADED: ["QUEUED", "PROCESSING", "FAILED", "DELETING"],
  QUEUED: ["PROCESSING", "FAILED", "DELETING"],
  RETRYING: ["PROCESSING", "FAILED", "DELETING"],
  PROCESSING: [
    "EXTRACTED",
    "CHUNKED",
    "EMBEDDED",
    "COMPLETED",
    "FAILED",
    "QUEUED",
    "RETRYING",
    "DELETING",
  ],
  EXTRACTED: ["CHUNKING", "PROCESSING", "FAILED", "DELETING"],
  CHUNKING: ["CHUNKED", "FAILED", "DELETING"],
  CHUNKED: ["EMBEDDING", "PROCESSING", "FAILED", "DELETING"],
  EMBEDDING: ["EMBEDDED", "FAILED", "DELETING"],
  EMBEDDED: ["INDEXING", "PROCESSING", "FAILED", "DELETING"],
  INDEXING: ["INDEXED", "COMPLETED", "FAILED", "DELETING"],
  INDEXED: ["COMPLETED", "EMBEDDING", "PROCESSING", "FAILED", "DELETING"],
  COMPLETED: ["EMBEDDING", "PROCESSING", "DELETING"],
  FAILED: ["QUEUED", "RETRYING", "PROCESSING", "DELETING"],
  DELETING: ["DELETED", "DELETING", "FAILED"],
  DELETED: [],
};

export function isValidTransition(from: string, to: string): boolean {
  if (from === to) return true;
  return TRANSITIONS[from]?.includes(to) ?? false;
}

export function assertValidTransition(from: string, to: string): void {
  if (!isValidTransition(from, to)) {
    throw new PermanentIngestionError(
      "INVALID_TRANSITION",
      `Invalid status transition: ${from} -> ${to}`,
    );
  }
}

export function isActiveStatus(status: string): boolean {
  return (ACTIVE_STATUSES as readonly string[]).includes(status);
}

export function isTerminalStatus(status: string): boolean {
  return (TERMINAL_STATUSES as readonly string[]).includes(status);
}

export function isDeletionStatus(status: string): boolean {
  return (DELETION_STATUSES as readonly string[]).includes(status);
}

export function canStartAttempt(status: string): boolean {
  return (
    (UPLOADED_STATUSES as readonly string[]).includes(status) ||
    (QUEUED_STATUSES as readonly string[]).includes(status) ||
    status === "PROCESSING" ||
    status === "FAILED" ||
    status === "INDEXED" ||
    status === "COMPLETED"
  );
}

export function isQueryableStatus(status: string): boolean {
  return (QUERYABLE_STATUSES as readonly string[]).includes(status);
}
