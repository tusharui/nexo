import type { RetrievalMethodDiagnostics, RetrievalMode, RetrievalSource } from "@/lib/retrieval/types";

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

export interface HybridRetrievalLogFields {
  knowledgeBaseId: string;
  organizationId: string;
  mode: RetrievalMode;
  totalDurationMs: number;
  embeddingDurationMs?: number;
  dense: RetrievalMethodDiagnostics;
  keyword: RetrievalMethodDiagnostics;
  rrfDurationMs?: number;
  fusedCount: number;
  degraded: boolean;
  failures: Array<{ method: RetrievalSource | "embedding"; code: string }>;
}

/** Structured, content-free observability for hybrid retrieval. */
export function logHybridRetrieval(fields: HybridRetrievalLogFields): void {
  console.info(
    JSON.stringify({
      event: "retrieval.hybrid",
      knowledgeBaseId: fields.knowledgeBaseId,
      organizationId: fields.organizationId,
      mode: fields.mode,
      totalDurationMs: fields.totalDurationMs,
      embeddingDurationMs: fields.embeddingDurationMs ?? null,
      dense: fields.dense,
      keyword: fields.keyword,
      rrfDurationMs: fields.rrfDurationMs ?? null,
      fusedCount: fields.fusedCount,
      degraded: fields.degraded,
      failures: fields.failures,
      timestamp: new Date().toISOString(),
    }),
  );
}

export function logRetrievalFailure(
  method: RetrievalSource | "embedding",
  code: string,
  fields: Pick<RetrievalLogFields, "knowledgeBaseId" | "organizationId">,
): void {
  console.warn(
    JSON.stringify({
      event: "retrieval.method_failed",
      method,
      code,
      knowledgeBaseId: fields.knowledgeBaseId,
      organizationId: fields.organizationId,
      timestamp: new Date().toISOString(),
    }),
  );
}
