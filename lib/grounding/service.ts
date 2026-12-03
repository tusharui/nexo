import { resolveGroundingConfig } from "@/lib/grounding/config";
import { resolveCitations } from "@/lib/generation/citations";
import type { GenerationCitation, GenerationSource } from "@/lib/generation/types";
import type {
  GroundingConfig,
  GroundingDiagnostics,
  GroundingInput,
  GroundingResult,
} from "@/lib/grounding/types";

export const GROUNDING_ABSTENTION_ANSWER =
  "I couldn't find enough information in your uploaded documents to answer this question.";

function resolveConflicts(
  conflicts: GroundingInput["conflicts"],
  sourceIds: Set<string>,
  config: GroundingConfig,
): { accepted: GroundingResult["conflicts"]; rejected: number } {
  const accepted: GroundingResult["conflicts"] = [];
  let rejected = 0;

  for (const conflict of conflicts) {
    if (!config.enabled || accepted.length >= config.maxConflicts) {
      rejected += 1;
      continue;
    }
    const validSourceIds = conflict.source_ids.filter((id) => sourceIds.has(id));
    if (conflict.summary.trim().length === 0 || validSourceIds.length === 0) {
      rejected += 1;
      continue;
    }
    accepted.push({
      summary: conflict.summary.slice(0, 500),
      sourceIds: validSourceIds,
    });
  }

  return { accepted, rejected };
}

export function groundAnswer(input: GroundingInput): GroundingResult {
  const config: GroundingConfig = resolveGroundingConfig(input.config);
  const sources: GenerationSource[] = input.sources.map((source) => ({
    sourceId: source.sourceId,
    chunkId: source.chunkId,
    documentId: source.documentId,
    documentName: source.documentName,
    content: source.content,
    ...(source.pageNumber !== undefined ? { pageNumber: source.pageNumber } : {}),
    score: 1,
  }));
  const sourceById = new Map(sources.map((source) => [source.sourceId, source]));
  const citations: GenerationCitation[] = resolveCitations(input.citations, sources);
  const rejectedSourceIds: string[] = [];

  for (const citation of input.citations) {
    const source = sourceById.get(citation.source_id);
    if (
      !source ||
      source.chunkId !== citation.chunk_id ||
      source.documentId !== citation.document_id
    ) {
      rejectedSourceIds.push(citation.source_id);
      continue;
    }
    const quote = citation.quote?.trim().slice(0, 240);
    if (quote && !source.content.toLowerCase().includes(quote.toLowerCase())) {
      rejectedSourceIds.push(citation.source_id);
    }
  }

  const conflicts = resolveConflicts(
    input.conflicts,
    new Set(sources.map((source) => source.sourceId)),
    config,
  );

  let abstained = false;
  let abstentionReason: GroundingDiagnostics["abstentionReason"];
  if (input.insufficientContext) {
    abstained = true;
    abstentionReason = "INSUFFICIENT_CONTEXT";
  } else if (config.enabled && config.requireCitations && citations.length === 0) {
    abstained = true;
    abstentionReason = "NO_CITATIONS";
  }

  const diagnostics: GroundingDiagnostics = {
    enabled: config.enabled,
    sourceCount: sources.length,
    citationCount: citations.length,
    rejectedCitationCount: input.citations.length - citations.length,
    rejectedSourceIds: [...new Set(rejectedSourceIds)],
    conflictCount: conflicts.accepted.length,
    rejectedConflictCount: conflicts.rejected,
    confidence: input.confidence,
    abstained,
    ...(abstentionReason ? { abstentionReason } : {}),
  };

  return {
    answer: abstained ? GROUNDING_ABSTENTION_ANSWER : input.answer,
    citations,
    insufficientContext: abstained || input.insufficientContext,
    conflicts: conflicts.accepted,
    diagnostics,
  };
}
