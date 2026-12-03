import { chunkExtractedDocument } from "@/lib/chunking/service";
import { embedDocumentChunks } from "@/lib/embeddings/service";
import { extractDocument } from "@/lib/extraction/service";
import { classifyError } from "@/lib/ingestion/errors";
import type { IngestionStages, StageResult } from "@/lib/ingestion/types";
import { indexDocumentChunks } from "@/lib/qdrant/service";

type StageOutcome =
  | {
      outcome: string;
      reason?: string;
      error?: { code: string; message: string };
      chunks?: number | unknown[];
      vectors?: number;
      pointCount?: number;
    };

function countOf(value: number | unknown[] | undefined): number | undefined {
  if (Array.isArray(value)) return value.length;
  return value;
}

function toStageResult(outcome: StageOutcome): StageResult {
  if (
    outcome.outcome === "extracted" ||
    outcome.outcome === "chunked" ||
    outcome.outcome === "embedded" ||
    outcome.outcome === "indexed"
  ) {
    const count = countOf(outcome.chunks) ?? outcome.pointCount;
    return {
      outcome: "completed",
      chunks: count,
      vectors: outcome.vectors ?? count,
    };
  }
  if (outcome.outcome === "skipped") {
    return { outcome: "skipped", reason: outcome.reason ?? "skipped" };
  }
  const failure = classifyError({
    code: outcome.error?.code ?? "INTERNAL_ERROR",
    message: outcome.error?.message ?? "Stage failed",
  });
  return { outcome: "failed", error: failure };
}

export function createDefaultStages(): IngestionStages {
  return {
    async extract(documentId) {
      return toStageResult(await extractDocument(documentId));
    },
    async chunk(documentId) {
      return toStageResult(await chunkExtractedDocument(documentId));
    },
    async embed(documentId) {
      return toStageResult(await embedDocumentChunks(documentId));
    },
    async index(documentId) {
      return toStageResult(await indexDocumentChunks(documentId));
    },
  };
}
