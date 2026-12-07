import { createHash } from "node:crypto";
import { requireMembership } from "@/lib/db/access";
import { embedTexts } from "@/lib/embeddings/gemini";
import { EmbeddingError } from "@/lib/embeddings/errors";
import { logEmbedding } from "@/lib/embeddings/log";
import {
  claimDocumentForEmbedding,
  failDocumentForEmbedding,
  lookupDocumentForEmbedding,
  markDocumentEmbedded,
  persistEmbeddingMetadata,
} from "@/lib/embeddings/persistence";
import { resolveEmbeddingConfig } from "@/lib/embeddings/config";
import { createGeminiEmbeddingClient } from "@/lib/embeddings/gemini";
import type {
  ChunkEmbeddingResult,
  EmbeddingClient,
  EmbeddingConfig,
  EmbeddingResult,
  EmbeddingTarget,
} from "@/lib/embeddings/types";

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index]!);
    }
  });
  await Promise.all(workers);
  return results;
}

export type EmbeddingOutcome =
  | { outcome: "embedded"; documentId: string; embeddings: ChunkEmbeddingResult[] }
  | { outcome: "skipped"; documentId: string; reason: "already_done" | "in_progress" | "not_found" | "not_ready" }
  | { outcome: "failed"; documentId: string; error: { code: string; message: string }; failedChunkIds?: string[] };

export interface EmbeddingDeps {
  lookup: typeof lookupDocumentForEmbedding;
  claim: typeof claimDocumentForEmbedding;
  persistMetadata: typeof persistEmbeddingMetadata;
  markEmbedded: typeof markDocumentEmbedded;
  failDocument: typeof failDocumentForEmbedding;
  authorize: (organizationId: string, userId: string) => Promise<void>;
  client: EmbeddingClient;
  config: Partial<EmbeddingConfig>;
  hashContent: (text: string) => string;
  forceRegenerate: boolean;
}

function createDefaultEmbeddingClient(): EmbeddingClient {
  const ai = createGeminiEmbeddingClient();
  return {
    embedTexts: (params) =>
      embedTexts({
        ...params,
        embedContent: (request) => ai.models.embedContent(request),
      }),
  };
}

const defaultDeps: EmbeddingDeps = {
  lookup: lookupDocumentForEmbedding,
  claim: claimDocumentForEmbedding,
  persistMetadata: persistEmbeddingMetadata,
  markEmbedded: markDocumentEmbedded,
  failDocument: failDocumentForEmbedding,
  authorize: async (organizationId, userId) => {
    await requireMembership(organizationId, userId);
  },
  client: createDefaultEmbeddingClient(),
  config: {},
  hashContent: (text) => createHash("sha256").update(text).digest("hex"),
  forceRegenerate: false,
};

function isValid(existing: EmbeddingTarget["chunks"][number]["embedding"], desired: EmbeddingConfig, hash: string): boolean {
  return (
    existing?.status === "SUCCEEDED" &&
    existing.model === desired.model &&
    existing.dimensions === desired.dimensions &&
    existing.contentHash === hash
  );
}

export async function embedDocumentChunks(
  documentId: string,
  overrides: Partial<EmbeddingDeps> = {},
): Promise<EmbeddingOutcome> {
  const deps: EmbeddingDeps = { ...defaultDeps, ...overrides };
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
      error: { code: "UNAUTHORIZED", message: "Not authorized to embed this document" },
    };
  }

  const config = resolveEmbeddingConfig(deps.config);
  const needs = deps.forceRegenerate
    ? [...target.chunks]
    : target.chunks.filter((chunk) => {
        const hash = deps.hashContent(chunk.content);
        return !isValid(chunk.embedding, config, hash);
      });

  const emptyChunks = target.chunks.filter((chunk) => chunk.content.length === 0);
  if (emptyChunks.length > 0) {
    for (const chunk of emptyChunks) {
      await deps.persistMetadata({
        chunkId: chunk.id,
        model: config.model,
        dimensions: config.dimensions,
        status: "FAILED",
        contentHash: null,
        errorMessage: "Chunk content is empty",
      });
    }
    await deps.failDocument(documentId, `Embedding failed for ${emptyChunks.length} empty chunk(s)`);
    return {
      outcome: "failed",
      documentId,
      error: { code: "EMPTY_TEXT", message: "Document contains empty chunks" },
      failedChunkIds: emptyChunks.map((chunk) => chunk.id),
    };
  }

  if (needs.length === 0 && !deps.forceRegenerate) {
    if (target.status === "EMBEDDED") {
      logEmbedding("skipped", { documentId, reason: "already_done", durationMs: Date.now() - started });
      return { outcome: "skipped", documentId, reason: "already_done" };
    }
    await deps.markEmbedded(documentId);
    return { outcome: "embedded", documentId, embeddings: [] };
  }

  if (target.status !== "CHUNKED" && target.status !== "EMBEDDED" && target.status !== "FAILED" && target.status !== "PROCESSING") {
    return { outcome: "skipped", documentId, reason: "not_ready" };
  }

  const claim = await deps.claim(documentId);
  if (claim.outcome !== "claimed") {
    logEmbedding("skipped", { documentId, reason: claim.outcome, durationMs: Date.now() - started });
    return { outcome: "skipped", documentId, reason: claim.outcome };
  }

  logEmbedding("started", { documentId });
  const failedChunkIds: string[] = [];
  const embeddings: ChunkEmbeddingResult[] = [];

  const current = await deps.lookup(documentId);
  if (!current || current.status === "DELETING" || current.status === "DELETED") {
    return {
      outcome: "failed",
      documentId,
      error: { code: "INTERNAL_ERROR", message: "Document deletion started during embedding" },
    };
  }

  try {
    const batches: (typeof needs)[] = [];
    for (let index = 0; index < needs.length; index += config.batchSize) {
      batches.push(needs.slice(index, index + config.batchSize));
    }

    await mapWithConcurrency(batches, config.concurrency, async (batch) => {
      const texts = batch.map((chunk) => chunk.content);
      const results = await deps.client.embedTexts({
        texts,
        taskType: "RETRIEVAL_DOCUMENT",
        config,
      });

      for (let index = 0; index < batch.length; index += 1) {
        const chunk = batch[index];
        if (!chunk) continue;
        const result = results[index];
        const hash = deps.hashContent(chunk.content);

        if (result?.status === "SUCCESS") {
          await deps.persistMetadata({
            chunkId: chunk.id,
            model: config.model,
            dimensions: config.dimensions,
            status: "SUCCEEDED",
            contentHash: hash,
            errorMessage: null,
          });
          embeddings.push({
            chunkId: chunk.id,
            model: config.model,
            dimensions: config.dimensions,
            vector: result.vector,
            status: "SUCCESS",
          });
        } else {
          const message = result?.error ?? "Embedding generation failed";
          await deps.persistMetadata({
            chunkId: chunk.id,
            model: config.model,
            dimensions: config.dimensions,
            status: "FAILED",
            contentHash: hash,
            errorMessage: message,
          });
          failedChunkIds.push(chunk.id);
          embeddings.push({
            chunkId: chunk.id,
            model: config.model,
            dimensions: config.dimensions,
            vector: [],
            status: "FAILED",
            error: message,
          });
        }
      }
    });
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 300) : "Embedding generation failed";
    await deps.failDocument(documentId, message).catch(() => undefined);
    logEmbedding("failed", { documentId, code: "INTERNAL_ERROR", durationMs: Date.now() - started });
    return {
      outcome: "failed",
      documentId,
      error: { code: "INTERNAL_ERROR", message },
    };
  }

  if (failedChunkIds.length > 0) {
    const quotaExceeded = embeddings.some(
      (entry) => entry.status === "FAILED" && /quota|429|rate limit/i.test(entry.error ?? ""),
    );
    const message = quotaExceeded
      ? "Gemini embedding quota exceeded - enable billing or retry later"
      : `Embedding failed for ${failedChunkIds.length} chunk(s)`;
    await deps.failDocument(documentId, message).catch(() => undefined);
    logEmbedding("failed", {
      documentId,
      code: "BATCH_FAILED",
      chunkCount: failedChunkIds.length,
      durationMs: Date.now() - started,
    });
    return {
      outcome: "failed",
      documentId,
      error: {
        code: "BATCH_FAILED",
        message,
      },
      failedChunkIds,
    };
  }

  await deps.markEmbedded(documentId);
  logEmbedding("completed", {
    documentId,
    chunkCount: embeddings.length,
    durationMs: Date.now() - started,
  });
  return { outcome: "embedded", documentId, embeddings };
}

export async function embedQueryText(
  text: string,
  overrides: Partial<EmbeddingDeps> = {},
): Promise<EmbeddingResult> {
  const deps: EmbeddingDeps = { ...defaultDeps, ...overrides };
  const config = resolveEmbeddingConfig(deps.config);
  const results = await embedTexts({
    texts: [text],
    taskType: "RETRIEVAL_QUERY",
    config,
    embedContent: (request) => createGeminiEmbeddingClient().models.embedContent(request),
  });
  const result = results[0];
  if (!result) {
    throw new EmbeddingError("INTERNAL_ERROR", "Query embedding was not returned", false);
  }
  return result;
}
