import type { GenerationCitation } from "@/lib/generation/types";

export interface GroundingConfig {
  enabled: boolean;
  requireCitations: boolean;
  maxConflicts: number;
}

export interface GroundingInput {
  answer: string;
  citations: Array<{
    source_id: string;
    chunk_id: string;
    document_id: string;
    page_number?: number;
    quote?: string;
  }>;
  insufficientContext: boolean;
  conflicts: Array<{ summary: string; source_ids: string[] }>;
  confidence: "high" | "medium" | "low";
  sources: Array<{
    sourceId: string;
    chunkId: string;
    documentId: string;
    documentName: string;
    content: string;
    pageNumber?: number;
    quote?: string;
  }>;
  config?: Partial<GroundingConfig>;
}

export interface GroundingDiagnostics {
  enabled: boolean;
  sourceCount: number;
  citationCount: number;
  rejectedCitationCount: number;
  rejectedSourceIds: string[];
  conflictCount: number;
  rejectedConflictCount: number;
  confidence: "high" | "medium" | "low";
  abstained: boolean;
  abstentionReason?: "INSUFFICIENT_CONTEXT" | "NO_CITATIONS" | "INVALID_RESPONSE";
}

export interface GroundingResult {
  answer: string;
  citations: GenerationCitation[];
  insufficientContext: boolean;
  conflicts: Array<{ summary: string; sourceIds: string[] }>;
  diagnostics: GroundingDiagnostics;
}
