import { z } from "zod";
import { requireMembership } from "@/lib/db/access";
import { chunkDocument } from "@/lib/chunking/chunk";
import { ChunkingError, type ChunkingErrorCode } from "@/lib/chunking/errors";
import { logChunking } from "@/lib/chunking/log";
import {
  claimDocumentForChunking,
  failChunking,
  lookupDocumentForChunking,
  persistChunks,
  type ChunkClaimOutcome,
} from "@/lib/chunking/persistence";
import type { ChunkingConfig, TextChunk } from "@/lib/chunking/types";

export type ChunkingOutcome =
  | {
      outcome: "chunked";
      documentId: string;
      chunks: TextChunk[];
    }
  | {
      outcome: "skipped";
      documentId: string;
      reason: "already_done" | "in_progress" | "not_found" | "not_ready";
    }
  | {
      outcome: "failed";
      documentId: string;
      error: { code: ChunkingErrorCode; message: string };
    };

export interface ChunkingDeps {
  lookup: typeof lookupDocumentForChunking;
  claim: typeof claimDocumentForChunking;
  persist: typeof persistChunks;
  fail: typeof failChunking;
  authorize: (organizationId: string, userId: string) => Promise<void>;
  config: Partial<ChunkingConfig>;
}

const defaultDeps: ChunkingDeps = {
  lookup: lookupDocumentForChunking,
  claim: claimDocumentForChunking,
  persist: persistChunks,
  fail: failChunking,
  authorize: async (organizationId, userId) => {
    await requireMembership(organizationId, userId);
  },
  config: {},
};

function toChunkingError(error: unknown): ChunkingError {
  if (error instanceof ChunkingError) return error;
  if (error instanceof z.ZodError) {
    return new ChunkingError(
      "INVALID_CONFIG",
      "Invalid chunking configuration",
      false,
    );
  }
  return new ChunkingError("INTERNAL_ERROR", "Chunking failed");
}

export async function chunkExtractedDocument(
  documentId: string,
  overrides: Partial<ChunkingDeps> = {},
): Promise<ChunkingOutcome> {
  const deps: ChunkingDeps = { ...defaultDeps, ...overrides };
  const started = Date.now();

  const target = await deps.lookup(documentId);
  if (!target) {
    return { outcome: "skipped", documentId, reason: "not_found" };
  }

  try {
    await deps.authorize(target.organizationId, target.uploadedBy);
  } catch {
    return {
      outcome: "failed",
      documentId,
      error: {
        code: "UNAUTHORIZED",
        message: "Not authorized to chunk this document",
      },
    };
  }

  let claim: ChunkClaimOutcome;
  try {
    claim = await deps.claim(documentId);
  } catch {
    return {
      outcome: "failed",
      documentId,
      error: {
        code: "PERSISTENCE_FAILED",
        message: "Could not start document chunking",
      },
    };
  }

  if (claim.outcome !== "claimed") {
    logChunking("skipped", {
      documentId,
      reason: claim.outcome,
      durationMs: Date.now() - started,
    });
    return {
      outcome: "skipped",
      documentId,
      reason: claim.outcome,
    };
  }

  const claimed = claim.document;
  logChunking("started", { documentId });
  let chunks: TextChunk[];
  try {
    chunks = chunkDocument({
      text: claimed.text,
      document: {
        id: claimed.id,
        organizationId: claimed.organizationId,
        knowledgeBaseId: claimed.knowledgeBaseId,
        filename: claimed.filename,
      },
      sections: claimed.sections,
      config: deps.config,
    });
  } catch (error) {
    const failure = toChunkingError(error);
    return finalizeFailure(deps, documentId, failure, started);
  }

  if (claimed.status === "DELETING" || claimed.status === "DELETED") {
    return {
      outcome: "failed",
      documentId,
      error: { code: "INTERNAL_ERROR", message: "Document deletion started during chunking" },
    };
  }

  try {
    await deps.persist(documentId, chunks);
  } catch (error) {
    const failure = toChunkingError(error);
    return finalizeFailure(deps, documentId, failure, started);
  }

  logChunking("completed", {
    documentId,
    chunkCount: chunks.length,
    durationMs: Date.now() - started,
  });
  return { outcome: "chunked", documentId, chunks };
}

async function finalizeFailure(
  deps: ChunkingDeps,
  documentId: string,
  failure: ChunkingError,
  started: number,
): Promise<ChunkingOutcome> {
  try {
    await deps.fail(documentId, failure.message);
  } catch {
    logChunking("failed", {
      documentId,
      code: "PERSISTENCE_FAILED",
      durationMs: Date.now() - started,
    });
    return {
      outcome: "failed",
      documentId,
      error: {
        code: "PERSISTENCE_FAILED",
        message: "Chunking failed and the failure could not be recorded",
      },
    };
  }

  logChunking("failed", {
    documentId,
    code: failure.code,
    durationMs: Date.now() - started,
  });
  return {
    outcome: "failed",
    documentId,
    error: { code: failure.code, message: failure.message },
  };
}
