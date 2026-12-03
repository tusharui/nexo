import { embedQueryText } from "@/lib/embeddings/service";
import { RetrievalError } from "@/lib/retrieval/errors";
import { logRetrieval } from "@/lib/retrieval/log";
import { resolveRetrievalConfig } from "@/lib/retrieval/config";
import {
  fetchChunksByIds,
  getAuthorizedKnowledgeBase,
  verifyDocumentInKnowledgeBase,
} from "@/lib/retrieval/persistence";
import { getQdrantConfig } from "@/lib/qdrant/client";
import { runWithRetry } from "@/lib/qdrant/retry";
import { resolveEmbeddingConfig } from "@/lib/embeddings/config";
import { buildQdrantFilter } from "@/lib/retrieval/filters/qdrant";
import { chunkMatchesResolvedFilters } from "@/lib/retrieval/filters/match";
import { mergedDocumentIds, resolveRetrievalFilters } from "@/lib/retrieval/filters/schema";
import type { ResolvedRetrievalFilters } from "@/lib/retrieval/filters/types";
import type {
  RetrievedChunk,
  RetrievalConfig,
  RetrievalQueryInput,
  RetrievalResult,
} from "@/lib/retrieval/types";

export interface RetrievalDeps {
  getAuthorizedKnowledgeBase: typeof getAuthorizedKnowledgeBase;
  verifyDocumentInKnowledgeBase: typeof verifyDocumentInKnowledgeBase;
  embedQuery: (text: string, config: Partial<ReturnType<typeof resolveEmbeddingConfig>>) => Promise<{ status: string; vector: number[]; error?: string }>;
  search: (params: {
    collectionName: string;
    vector: number[];
    filter: Record<string, unknown>;
    limit: number;
    scoreThreshold?: number;
  }) => Promise<{ points: Array<{ id: string | number; score: number; payload?: Record<string, unknown> | null }> }>;
  fetchChunks: typeof fetchChunksByIds;
  retrievalConfig: Partial<RetrievalConfig>;
  embeddingConfig: Partial<ReturnType<typeof resolveEmbeddingConfig>>;
}

const defaultDeps: RetrievalDeps = {
  getAuthorizedKnowledgeBase,
  verifyDocumentInKnowledgeBase,
  embedQuery: async (text, config) => embedQueryText(text, { config }),
  search: async (params) => {
    const client = await import("@/lib/qdrant/client").then((module) => module.getQdrantClient());
    const result = await client.query(params.collectionName, {
      query: params.vector,
      filter: params.filter,
      limit: params.limit,
      with_payload: true,
      with_vector: false,
      ...(params.scoreThreshold !== undefined
        ? { score_threshold: params.scoreThreshold }
        : {}),
    });
    return { points: result.points };
  },
  fetchChunks: fetchChunksByIds,
  retrievalConfig: {},
  embeddingConfig: {},
};

export async function retrieveRelevantChunks(
  input: RetrievalQueryInput,
  overrides: Partial<RetrievalDeps> = {},
): Promise<RetrievalResult> {
  const deps: RetrievalDeps = { ...defaultDeps, ...overrides };
  const started = Date.now();
  const config = resolveRetrievalConfig(deps.retrievalConfig);
  const embeddingConfig = resolveEmbeddingConfig(deps.embeddingConfig);

  if (input.signal?.aborted) {
    throw new RetrievalError("ABORTED", "Retrieval was aborted", false);
  }
  if (input.query.trim().length === 0) {
    throw new RetrievalError("INVALID_QUERY", "Query must not be empty", false);
  }
  if (input.query.length > config.maxQueryLength) {
    throw new RetrievalError("INVALID_QUERY", "Query is too long", false);
  }

  const knowledgeBase = await deps.getAuthorizedKnowledgeBase(input.userId, input.knowledgeBaseId);
  if (!knowledgeBase) {
    throw new RetrievalError("UNAUTHORIZED", "Knowledge base not found or not authorized", false);
  }

  let resolvedFilters: ResolvedRetrievalFilters;
  try {
    resolvedFilters =
      input.resolvedFilters ??
      resolveRetrievalFilters(input.filters, knowledgeBase.organizationId, knowledgeBase.id);
  } catch {
    throw new RetrievalError("INVALID_FILTER", "Invalid retrieval filters", false);
  }

  for (const documentId of mergedDocumentIds(resolvedFilters)) {
    const valid = await deps.verifyDocumentInKnowledgeBase(
      documentId,
      knowledgeBase.id,
      knowledgeBase.organizationId,
    );
    if (!valid) {
      throw new RetrievalError("UNAUTHORIZED", "Document not found in this knowledge base", false);
    }
  }

  logRetrieval("started", {
    knowledgeBaseId: knowledgeBase.id,
    organizationId: knowledgeBase.organizationId,
  });

  if (input.signal?.aborted) {
    throw new RetrievalError("ABORTED", "Retrieval was aborted", false);
  }

  const embedding = await deps.embedQuery(input.query, embeddingConfig);
  if (embedding.status !== "SUCCESS" || !Array.isArray(embedding.vector)) {
    throw new RetrievalError("EMBEDDING_FAILED", embedding.error ?? "Query embedding failed", true);
  }
  if (embedding.vector.length !== embeddingConfig.dimensions) {
    throw new RetrievalError("EMBEDDING_FAILED", "Query embedding has invalid dimensions", false);
  }
  if (!embedding.vector.every(Number.isFinite)) {
    throw new RetrievalError("EMBEDDING_FAILED", "Query embedding contains a non-finite value", false);
  }

  const qdrantConfig = getQdrantConfig();
  const filter = buildQdrantFilter(resolvedFilters);

  let searchResult: { points: Array<{ id: string | number; score: number; payload?: Record<string, unknown> | null }> };
  try {
    searchResult = await runWithRetry(
      async () =>
        deps.search({
          collectionName: qdrantConfig.collectionName,
          vector: embedding.vector,
          filter,
          limit: config.topK,
          scoreThreshold: config.scoreThreshold,
        }),
      3,
      250,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 300) : "Qdrant search failed";
    logRetrieval("failed", {
      knowledgeBaseId: knowledgeBase.id,
      organizationId: knowledgeBase.organizationId,
      code: "SEARCH_FAILED",
      durationMs: Date.now() - started,
    });
    throw new RetrievalError("SEARCH_FAILED", message, true);
  }

  const hits = searchResult.points ?? [];
  const documentIds = mergedDocumentIds(resolvedFilters);
  const orderedChunkIds: string[] = [];
  const scoreByChunkId = new Map<string, number>();
  const payloadByChunkId = new Map<string, Record<string, unknown>>();

  for (const hit of hits) {
    const payload = hit.payload && typeof hit.payload === "object" ? hit.payload : {};
    if (payload.organizationId !== knowledgeBase.organizationId) continue;
    if (payload.knowledgeBaseId !== knowledgeBase.id) continue;
    if (documentIds.length > 0 && !documentIds.includes(String(payload.documentId))) continue;

    const chunkId =
      typeof payload.chunkId === "string"
        ? payload.chunkId
        : typeof hit.id === "string"
          ? hit.id
          : String(hit.id);
    if (!chunkId) continue;
    if (!orderedChunkIds.includes(chunkId)) {
      orderedChunkIds.push(chunkId);
      scoreByChunkId.set(chunkId, hit.score);
      payloadByChunkId.set(chunkId, payload);
    }
  }

  const chunks = await deps.fetchChunks(
    knowledgeBase.organizationId,
    knowledgeBase.id,
    orderedChunkIds,
  );
  const chunkById = new Map(chunks.map((chunk) => [chunk.id, chunk]));
  let filteredOutCount = 0;

  const results: RetrievedChunk[] = [];
  for (const chunkId of orderedChunkIds) {
    const chunk = chunkById.get(chunkId);
    if (!chunk) continue;
    if (!chunkMatchesResolvedFilters(chunk, resolvedFilters)) {
      filteredOutCount += 1;
      continue;
    }
    const payload = payloadByChunkId.get(chunkId) ?? {};
    const metadata =
      chunk.metadata && typeof chunk.metadata === "object" && !Array.isArray(chunk.metadata)
        ? (chunk.metadata as Record<string, unknown>)
        : {};
    const score = scoreByChunkId.get(chunkId) ?? 0;
    const rank = results.length + 1;

    results.push({
      chunkId: chunk.id,
      documentId: chunk.document.id,
      documentName: chunk.document.name,
      content: chunk.content,
      knowledgeBaseId: knowledgeBase.id,
      organizationId: knowledgeBase.organizationId,
      score,
      retrievalSource: "dense",
      matchedSources: ["dense"],
      originalRank: rank,
      originalScore: score,
      dense: { rank, score },
      metadata: {
        chunkIndex: chunk.chunkIndex,
        ...(chunk.pageNumber !== null ? { pageNumber: chunk.pageNumber } : {}),
        ...(typeof payload.sectionHeading === "string"
          ? { sectionHeading: payload.sectionHeading }
          : typeof metadata.sectionHeading === "string"
            ? { sectionHeading: metadata.sectionHeading }
            : {}),
        ...(typeof metadata.startChar === "number" ? { startChar: metadata.startChar } : {}),
        ...(typeof metadata.endChar === "number" ? { endChar: metadata.endChar } : {}),
        ...(typeof metadata.characterCount === "number"
          ? { characterCount: metadata.characterCount }
          : {}),
      },
    });
  }

  const durationMs = Date.now() - started;
  logRetrieval("completed", {
    knowledgeBaseId: knowledgeBase.id,
    organizationId: knowledgeBase.organizationId,
    resultCount: results.length,
    durationMs,
  });

  return {
    results,
    diagnostics: {
      mode: "dense",
      totalDurationMs: durationMs,
      dense: {
        attempted: true,
        succeeded: true,
        durationMs,
        resultCount: results.length,
        filteredOutCount,
      },
      keyword: {
        attempted: false,
        succeeded: false,
        durationMs: 0,
        resultCount: 0,
        filteredOutCount: 0,
      },
      fusedCount: results.length,
      degraded: false,
      failures: [],
    },
  };
}
