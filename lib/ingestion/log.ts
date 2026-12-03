export interface IngestionLogFields {
  event: string;
  documentId?: string;
  jobId?: string | null;
  userId?: string;
  organizationId?: string;
  stage?: string;
  status?: string;
  attempt?: number;
  retryCount?: number;
  code?: string;
  reason?: string | null;
  durationMs?: number | null;
  chunkCount?: number | null;
  vectorCount?: number | null;
}

export function logIngestion(fields: IngestionLogFields): void {
  const entry = {
    ...fields,
    timestamp: new Date().toISOString(),
  };
  console.log(JSON.stringify(entry));
}

export function logIngestionError(fields: IngestionLogFields, error: unknown): void {
  const message = error instanceof Error ? error.message : "Unknown error";
  logIngestion({ ...fields, reason: message.slice(0, 300) });
}
