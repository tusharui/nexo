export interface ChunkingLogFields {
  documentId: string;
  chunkCount?: number;
  durationMs?: number;
  code?: string;
  reason?: string;
}

export function logChunking(
  event: "started" | "completed" | "skipped" | "failed",
  fields: ChunkingLogFields,
): void {
  console.info(
    JSON.stringify({
      event: `chunking.${event}`,
      documentId: fields.documentId,
      chunkCount: fields.chunkCount ?? null,
      durationMs: fields.durationMs ?? null,
      code: fields.code ?? null,
      reason: fields.reason ?? null,
      timestamp: new Date().toISOString(),
    }),
  );
}
