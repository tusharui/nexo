import type { RerankDiagnostics } from "@/lib/reranking/types";

export interface RerankLogFields {
  knowledgeBaseId?: string;
  organizationId?: string;
  diagnostics: RerankDiagnostics;
}

export function logRerank(fields: RerankLogFields): void {
  const diagnostics = fields.diagnostics;
  console.info(
    JSON.stringify({
      event: "retrieval.rerank",
      knowledgeBaseId: fields.knowledgeBaseId ?? null,
      organizationId: fields.organizationId ?? null,
      enabled: diagnostics.enabled,
      attempted: diagnostics.attempted,
      provider: diagnostics.provider,
      model: diagnostics.model,
      candidateCount: diagnostics.candidateCount,
      deduplicatedCount: diagnostics.deduplicatedCount,
      cappedCount: diagnostics.cappedCount,
      sentCount: diagnostics.sentCount,
      rerankedCount: diagnostics.rerankedCount,
      unscoredCount: diagnostics.unscoredCount,
      resultCount: diagnostics.resultCount,
      inputCharacters: diagnostics.inputCharacters,
      durationMs: diagnostics.durationMs,
      providerDurationMs: diagnostics.providerDurationMs,
      retryCount: diagnostics.retryCount,
      partial: diagnostics.partial,
      fallbackUsed: diagnostics.fallbackUsed,
      degraded: diagnostics.degraded,
      failureCode: diagnostics.failureCode ?? null,
      usage: diagnostics.usage,
      estimatedCostUsd: diagnostics.estimatedCostUsd,
      timestamp: new Date().toISOString(),
    }),
  );
}
