export interface EmbeddingLogFields {
  documentId: string;
  chunkCount?: number;
  durationMs?: number;
  code?: string;
  reason?: string;
}

export function logEmbedding(
  event: "started" | "completed" | "skipped" | "failed",
  fields: EmbeddingLogFields,
): void {
  console.info(
    JSON.stringify({
      event: `embedding.${event}`,
      documentId: fields.documentId,
      chunkCount: fields.chunkCount ?? null,
      durationMs: fields.durationMs ?? null,
      code: fields.code ?? null,
      reason: fields.reason ?? null,
      timestamp: new Date().toISOString(),
    }),
  );
}
