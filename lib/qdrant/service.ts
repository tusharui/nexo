import { createHash } from "node:crypto";
import { requireMembership } from "@/lib/db/access";
import { resolveEmbeddingConfig } from "@/lib/embeddings/config";
import { embedDocumentChunks } from "@/lib/embeddings/service";
import { isDeletionStatus } from "@/lib/ingestion/lifecycle";
import { QdrantError } from "@/lib/qdrant/errors";
import { ensureQdrantCollection } from "@/lib/qdrant/collection";
import { toQdrantPointId } from "@/lib/qdrant/ids";
import { logQdrant } from "@/lib/qdrant/log";
import { buildQdrantPayload } from "@/lib/qdrant/payload";
import {
  claimDocumentForIndexing,
  failDocumentForIndexing,
  getDocumentIndexForMember as getStoredDocumentIndex,
  lookupDocumentForIndexing,
  markDocumentIndexDeleted,
  persistIndexingSuccess,
} from "@/lib/qdrant/persistence";
import { runWithRetry } from "@/lib/qdrant/retry";
import { getQdrantClient, getQdrantConfig } from "@/lib/qdrant/client";
import type {
  QdrantConfig,
  QdrantGateway,
  QdrantPoint,
} from "@/lib/qdrant/types";

export type QdrantIndexOutcome =
  | { outcome: "indexed"; documentId: string; pointCount: number }
  | { outcome: "skipped"; documentId: string; reason: "already_indexed" | "in_progress" | "not_found" | "not_ready" | "no_chunks" }
  | { outcome: "failed"; documentId: string; error: { code: string; message: string }; failedCount?: number };

export interface QdrantDeps {
  lookup: typeof lookupDocumentForIndexing;
  claim: typeof claimDocumentForIndexing;
  persistSuccess: typeof persistIndexingSuccess;
  fail: typeof failDocumentForIndexing;
  markDeleted: typeof markDocumentIndexDeleted;
  authorize: (organizationId: string, userId: string) => Promise<void>;
  gateway: QdrantGateway;
  ensureCollection: (config: QdrantConfig) => Promise<void>;
  config: Partial<QdrantConfig>;
  embeddingConfig: Partial<ReturnType<typeof resolveEmbeddingConfig>>;
  hashContent: (text: string) => string;
}

const defaultGateway: QdrantGateway = {
  getCollection: (name) => getQdrantClient().getCollection(name),
  createCollection: (name, body) =>
    getQdrantClient().createCollection(name, body as never),
  createPayloadIndex: (name, body) =>
    getQdrantClient().createPayloadIndex(name, body as never),
  upsert: (name, body) => getQdrantClient().upsert(name, body as never),
  delete: (name, body) => getQdrantClient().delete(name, body as never),
  retrieve: (name, body) => getQdrantClient().retrieve(name, body as never) as Promise<Array<{ id: string | number; vector?: number[] | Record<string, number[]> }>>,
  query: (name, body) => getQdrantClient().query(name, body as never) as Promise<{ points: Array<{ id: string | number; score: number; payload?: Record<string, unknown> | null }> }>,
  scroll: (name, body) => getQdrantClient().scroll(name, body as never) as Promise<{ points: Array<{ id: string | number }>; next_page_offset?: string | number | null }>,
};

const defaultDeps: QdrantDeps = {
  lookup: lookupDocumentForIndexing,
  claim: claimDocumentForIndexing,
  persistSuccess: persistIndexingSuccess,
  fail: failDocumentForIndexing,
  markDeleted: markDocumentIndexDeleted,
  authorize: async (organizationId, userId) => {
    await requireMembership(organizationId, userId);
  },
  gateway: defaultGateway,
  ensureCollection: async (config) => {
    await ensureQdrantCollection(getQdrantClient(), config);
  },
  config: {},
  embeddingConfig: {},
  hashContent: (text) => createHash("sha256").update(text).digest("hex"),
};

function safeErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message.slice(0, 300);
  return "Unknown indexing error";
}

function getVector(value: unknown): number[] | null {
  if (Array.isArray(value)) return value.filter((item): item is number => typeof item === "number");
  if (value && typeof value === "object") {
    const candidate = Object.values(value as Record<string, unknown>)[0];
    if (Array.isArray(candidate)) {
      return candidate.filter((item): item is number => typeof item === "number");
    }
  }
  return null;
}

export async function indexDocumentChunks(
  documentId: string,
  overrides: Partial<QdrantDeps> = {},
): Promise<QdrantIndexOutcome> {
  const deps: QdrantDeps = { ...defaultDeps, ...overrides };
  const started = Date.now();
  const config = getQdrantConfig();
  const resolvedConfig = { ...config, ...deps.config };
  let embeddingConfig;
  try {
    embeddingConfig = resolveEmbeddingConfig(deps.embeddingConfig);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid embedding configuration";
    console.error("Qdrant embedding config error:", message);
    return {
      outcome: "failed",
      documentId,
      error: { code: "INVALID_CONFIG", message },
    };
  }
  const gateway = deps.gateway;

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
      error: { code: "UNAUTHORIZED", message: "Not authorized to index this document" },
    };
  }

  if (target.chunks.length === 0) {
    await deps.persistSuccess(documentId, 0);
    logQdrant("completed", { documentId, pointCount: 0, durationMs: Date.now() - started });
    return { outcome: "indexed", documentId, pointCount: 0 };
  }

  const invalidChunks = target.chunks.filter((chunk) => {
    const embedding = chunk.embedding;
    const hash = deps.hashContent(chunk.content);
    return (
      !embedding ||
      embedding.status !== "SUCCEEDED" ||
      embedding.model !== embeddingConfig.model ||
      embedding.dimensions !== embeddingConfig.dimensions ||
      embedding.contentHash !== hash
    );
  });

  const embeddingVectors = new Map<string, number[]>();
  if (invalidChunks.length > 0) {
    const embeddingResult = await embedDocumentChunks(documentId, {
      config: deps.embeddingConfig,
      forceRegenerate: true,
    });
    if (embeddingResult.outcome === "failed") {
      await deps.fail(documentId, "Embedding generation failed before indexing", 0).catch(() => undefined);
      return {
        outcome: "failed",
        documentId,
        error: { code: "EMBEDDING_FAILED", message: embeddingResult.error.message },
      };
    }
    if (embeddingResult.outcome === "embedded") {
      for (const embedding of embeddingResult.embeddings) {
        embeddingVectors.set(embedding.chunkId, embedding.vector);
      }
    }
  }

  for (const chunk of target.chunks) {
    const hash = deps.hashContent(chunk.content);
    if (chunk.embedding?.contentHash !== hash) {
      chunk.embedding = {
        model: embeddingConfig.model,
        dimensions: embeddingConfig.dimensions,
        status: "SUCCEEDED",
        contentHash: hash,
      };
    }
  }

  const pointIds = target.chunks.map((chunk) => toQdrantPointId(chunk.id));
  const desiredIds = new Set(pointIds);

  const missingVectors = target.chunks.filter((chunk) => !embeddingVectors.has(chunk.id));
  if (missingVectors.length > 0) {
    try {
      const retrieved = await gateway.retrieve(resolvedConfig.collectionName, {
        ids: missingVectors.map((chunk) => toQdrantPointId(chunk.id)),
        with_vector: true,
      });
      for (const record of retrieved) {
        const chunk = missingVectors.find(
          (item) => toQdrantPointId(item.id) === String(record.id),
        );
        const vector = getVector(record.vector);
        if (chunk && vector) embeddingVectors.set(chunk.id, vector);
      }
    } catch {
      // Missing points are handled below.
    }
  }

  const stillMissing = target.chunks.filter((chunk) => !embeddingVectors.has(chunk.id));
  if (stillMissing.length > 0) {
    const embeddingResult = await embedDocumentChunks(documentId, {
      config: deps.embeddingConfig,
      forceRegenerate: true,
    });
    if (embeddingResult.outcome === "failed") {
      await deps.fail(documentId, "Embedding generation failed before indexing", 0).catch(() => undefined);
      return {
        outcome: "failed",
        documentId,
        error: { code: "EMBEDDING_FAILED", message: embeddingResult.error.message },
      };
    }
    if (embeddingResult.outcome === "embedded") {
      for (const embedding of embeddingResult.embeddings) {
        embeddingVectors.set(embedding.chunkId, embedding.vector);
      }
    }
  }

  const points: QdrantPoint[] = [];
  for (const chunk of target.chunks) {
    const pointId = toQdrantPointId(chunk.id);
    const vector = embeddingVectors.get(chunk.id) ?? embeddingVectors.get(pointId);
    if (!vector || vector.length !== resolvedConfig.vectorSize || !vector.every(Number.isFinite)) {
      await deps.fail(documentId, "Missing or invalid embedding vector", points.length).catch(() => undefined);
      return {
        outcome: "failed",
        documentId,
        error: { code: "INVALID_VECTOR", message: "Missing or invalid embedding vector" },
        failedCount: target.chunks.length - points.length,
      };
    }

    const metadata =
      chunk.metadata && typeof chunk.metadata === "object" && !Array.isArray(chunk.metadata)
        ? (chunk.metadata as Record<string, unknown>)
        : {};

    points.push({
      id: pointId,
      vector,
      payload: buildQdrantPayload({
        organizationId: target.organizationId,
        knowledgeBaseId: target.knowledgeBaseId,
        documentId: target.id,
        chunkId: chunk.id,
        chunkIndex: chunk.chunkIndex,
        filename: target.filename,
        pageNumber: chunk.pageNumber,
        sectionHeading:
          typeof metadata.sectionHeading === "string" ? metadata.sectionHeading : null,
        contentHash:
          chunk.embedding?.contentHash ?? deps.hashContent(chunk.content),
        metadata,
      }),
    });
  }

  const claim = await deps.claim(documentId);
  if (claim.outcome !== "claimed") {
    logQdrant("skipped", { documentId, reason: claim.outcome, durationMs: Date.now() - started });
    return { outcome: "skipped", documentId, reason: claim.outcome };
  }

  try {
    await deps.ensureCollection(resolvedConfig);
  } catch (error) {
    await deps.fail(documentId, safeErrorMessage(error), 0).catch(() => undefined);
    return {
      outcome: "failed",
      documentId,
      error: { code: "INTERNAL_ERROR", message: safeErrorMessage(error) },
    };
  }

  let upsertedCount = 0;
  const batches: QdrantPoint[][] = [];
  for (let index = 0; index < points.length; index += resolvedConfig.batchSize) {
    batches.push(points.slice(index, index + resolvedConfig.batchSize));
  }

  try {
    for (const batch of batches) {
      const live = await deps.lookup(documentId);
      if (!live || isDeletionStatus(live.status)) {
        await deps.fail(documentId, "Document deletion started during indexing", upsertedCount).catch(() => undefined);
        return {
          outcome: "failed",
          documentId,
          error: { code: "DELETED_DURING_INDEXING", message: "Document deletion started during indexing" },
          failedCount: points.length - upsertedCount,
        };
      }
      await runWithRetry(
        async () => {
          await gateway.upsert(resolvedConfig.collectionName, {
            wait: true,
            points: batch,
          });
        },
        resolvedConfig.maxRetries,
        resolvedConfig.retryDelayMs,
      );
      upsertedCount += batch.length;
      logQdrant("batch_completed", {
        documentId,
        collection: resolvedConfig.collectionName,
        pointCount: batch.length,
        durationMs: Date.now() - started,
      });
    }
  } catch (error) {
    await deps.fail(documentId, safeErrorMessage(error), upsertedCount).catch(() => undefined);
    return {
      outcome: "failed",
      documentId,
      error: { code: "BATCH_FAILED", message: safeErrorMessage(error) },
      failedCount: points.length - upsertedCount,
    };
  }

  try {
    const existingIds = await scrollDocumentPointIds(gateway, resolvedConfig.collectionName, target.organizationId, documentId);
    const obsolete = existingIds.filter((id) => !desiredIds.has(id));
    for (let index = 0; index < obsolete.length; index += resolvedConfig.batchSize) {
      const batch = obsolete.slice(index, index + resolvedConfig.batchSize);
      if (batch.length === 0) continue;
      await runWithRetry(
        async () => {
          await gateway.delete(resolvedConfig.collectionName, {
            wait: true,
            points: batch,
          });
        },
        resolvedConfig.maxRetries,
        resolvedConfig.retryDelayMs,
      );
    }
  } catch (error) {
    await deps.fail(documentId, safeErrorMessage(error), upsertedCount).catch(() => undefined);
    return {
      outcome: "failed",
      documentId,
      error: { code: "BATCH_FAILED", message: safeErrorMessage(error) },
    };
  }

  try {
    const verified = await gateway.retrieve(resolvedConfig.collectionName, {
      ids: pointIds,
      with_payload: false,
      with_vector: false,
    });
    if (verified.length !== pointIds.length) {
      throw new QdrantError(
        "INTERNAL_ERROR",
        "Qdrant verification did not return all indexed points",
        true,
      );
    }
  } catch (error) {
    await deps.fail(documentId, safeErrorMessage(error), upsertedCount).catch(() => undefined);
    return {
      outcome: "failed",
      documentId,
      error: { code: "INTERNAL_ERROR", message: safeErrorMessage(error) },
    };
  }

  const finalDocument = await deps.lookup(documentId);
  if (!finalDocument || finalDocument.status === "DELETING" || finalDocument.status === "DELETED") {
    await deps.fail(documentId, "Document deletion started during indexing", upsertedCount).catch(() => undefined);
    return {
      outcome: "failed",
      documentId,
      error: { code: "INTERNAL_ERROR", message: "Document deletion started during indexing" },
    };
  }

  await deps.persistSuccess(documentId, pointIds.length);
  logQdrant("completed", {
    documentId,
    collection: resolvedConfig.collectionName,
    pointCount: pointIds.length,
    durationMs: Date.now() - started,
  });
  return { outcome: "indexed", documentId, pointCount: pointIds.length };
}

async function scrollDocumentPointIds(
  gateway: QdrantGateway,
  collectionName: string,
  organizationId: string,
  documentId: string,
): Promise<string[]> {
  const ids: string[] = [];
  let offset: string | number | null | undefined;

  while (true) {
    const response = await gateway.scroll(collectionName, {
      filter: {
        must: [
          { key: "documentId", match: { value: documentId } },
          { key: "organizationId", match: { value: organizationId } },
        ],
      },
      limit: 256,
      with_payload: false,
      with_vector: false,
      offset,
    });
    for (const point of response.points ?? []) {
      ids.push(String(point.id));
    }
    if (response.next_page_offset === null || response.next_page_offset === undefined) break;
    offset = response.next_page_offset;
  }

  return ids;
}

export async function deleteDocumentIndex(
  documentId: string,
  organizationId: string,
  overrides: Partial<QdrantDeps> = {},
): Promise<{ deleted: boolean }> {
  const deps: QdrantDeps = { ...defaultDeps, ...overrides };
  const started = Date.now();
  const config = { ...getQdrantConfig(), ...deps.config };
  const target = await deps.lookup(documentId);
  if (!target || target.organizationId !== organizationId) {
    return { deleted: false };
  }

  try {
    await deps.authorize(target.organizationId, target.uploadedBy);
  } catch {
    return { deleted: false };
  }

  try {
    await purgeDocumentVectors(documentId, organizationId, overrides);
    await deps.markDeleted(documentId);
    logQdrant("deleted", { documentId, collection: config.collectionName, durationMs: Date.now() - started });
    return { deleted: true };
  } catch (error) {
    await deps.fail(documentId, safeErrorMessage(error), 0).catch(() => undefined);
    return { deleted: false };
  }
}

export async function purgeDocumentVectors(
  documentId: string,
  organizationId: string,
  overrides: Partial<QdrantDeps> = {},
): Promise<void> {
  const deps: QdrantDeps = { ...defaultDeps, ...overrides };
  const config = { ...getQdrantConfig(), ...deps.config };
  await deps.ensureCollection(config);
  await runWithRetry(
    async () => {
      await deps.gateway.delete(config.collectionName, {
        wait: true,
        filter: {
          must: [
            { key: "documentId", match: { value: documentId } },
            { key: "organizationId", match: { value: organizationId } },
          ],
        },
      });
    },
    config.maxRetries,
    config.retryDelayMs,
  );
}

export interface DocumentVectorStatus {
  ok: boolean;
  found: number;
  expected: number;
  missing: string[];
  extra: string[];
}

export async function inspectDocumentVectors(
  documentId: string,
  organizationId: string,
  chunkIds: string[],
  overrides: Partial<QdrantDeps> = {},
): Promise<DocumentVectorStatus> {
  const deps: QdrantDeps = { ...defaultDeps, ...overrides };
  const config = { ...getQdrantConfig(), ...deps.config };
  const existing = await scrollDocumentPointIds(
    deps.gateway,
    config.collectionName,
    organizationId,
    documentId,
  );
  const desired = new Set(chunkIds.map(toQdrantPointId));
  const missing = [...desired].filter((id) => !existing.includes(id));
  const extra = existing.filter((id) => !desired.has(id));
  return {
    ok: missing.length === 0 && extra.length === 0,
    found: existing.length,
    expected: desired.size,
    missing,
    extra,
  };
}

export async function getDocumentIndexInfoForMember(
  organizationId: string,
  userId: string,
  documentId: string,
) {
  await requireMembership(organizationId, userId);
  return getStoredDocumentIndex(organizationId, userId, documentId);
}