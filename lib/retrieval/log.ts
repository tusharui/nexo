export interface RetrievalLogFields {
  knowledgeBaseId: string;
  organizationId: string;
  resultCount?: number;
  durationMs?: number;
  code?: string;
}

export function logRetrieval(
  event: "started" | "completed" | "failed",
  fields: RetrievalLogFields,
): void {
  console.info(
    JSON.stringify({
      event: `retrieval.${event}`,
      knowledgeBaseId: fields.knowledgeBaseId,
      organizationId: fields.organizationId,
      resultCount: fields.resultCount ?? null,
      durationMs: fields.durationMs ?? null,
      code: fields.code ?? null,
      timestamp: new Date().toISOString(),
    }),
  );
}
