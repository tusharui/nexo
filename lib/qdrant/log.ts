export interface QdrantLogFields {
  documentId?: string;
  collection?: string;
  pointCount?: number;
  batchCount?: number;
  durationMs?: number;
  code?: string;
  reason?: string;
}

export function logQdrant(
  event: string,
  fields: QdrantLogFields,
): void {
  console.info(
    JSON.stringify({
      event: `qdrant.${event}`,
      documentId: fields.documentId ?? null,
      collection: fields.collection ?? null,
      pointCount: fields.pointCount ?? null,
      batchCount: fields.batchCount ?? null,
      durationMs: fields.durationMs ?? null,
      code: fields.code ?? null,
      reason: fields.reason ?? null,
      timestamp: new Date().toISOString(),
    }),
  );
}
