import type { MMRDiagnostics } from "@/lib/mmr/types";

export interface MMRLogFields {
  knowledgeBaseId?: string;
  organizationId?: string;
  diagnostics: MMRDiagnostics;
}

export function logMMR(fields: MMRLogFields): void {
  const diagnostics = fields.diagnostics;
  console.info(
    JSON.stringify({
      event: "retrieval.mmr",
      knowledgeBaseId: fields.knowledgeBaseId ?? null,
      organizationId: fields.organizationId ?? null,
      enabled: diagnostics.enabled,
      attempted: diagnostics.attempted,
      lambda: diagnostics.lambda,
      candidateCount: diagnostics.candidateCount,
      deduplicatedCount: diagnostics.deduplicatedCount,
      selectedCount: diagnostics.selectedCount,
      validVectorCount: diagnostics.validVectorCount,
      missingVectorCount: diagnostics.missingVectorCount,
      invalidVectorCount: diagnostics.invalidVectorCount,
      embeddingDurationMs: diagnostics.embeddingDurationMs,
      vectorFetchDurationMs: diagnostics.vectorFetchDurationMs,
      durationMs: diagnostics.durationMs,
      degraded: diagnostics.degraded,
      fallbackUsed: diagnostics.fallbackUsed,
      failureCode: diagnostics.failureCode ?? null,
      timestamp: new Date().toISOString(),
    }),
  );
}
