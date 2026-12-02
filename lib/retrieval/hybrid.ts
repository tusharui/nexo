import { z } from "zod";
import { embedQueryText } from "@/lib/embeddings/service";
import { resolveEmbeddingConfig } from "@/lib/embeddings/config";
import { resolveHybridRetrievalConfig } from "@/lib/retrieval/config";
import { RetrievalError } from "@/lib/retrieval/errors";
import {
  logHybridRetrieval,
  logRetrievalFailure,
} from "@/lib/retrieval/log";
import { searchKeywordChunks } from "@/lib/retrieval/keyword";
import { fuseRrf } from "@/lib/retrieval/rrf";
import { retrieveRelevantChunks } from "@/lib/retrieval/service";
import {
  getAuthorizedKnowledgeBase,
  verifyDocumentInKnowledgeBase,
  verifyDocumentsInKnowledgeBase,
} from "@/lib/retrieval/persistence";
import { mergedDocumentIds, resolveRetrievalFilters } from "@/lib/retrieval/filters/schema";
import type { ResolvedRetrievalFilters } from "@/lib/retrieval/filters/types";
import type {
  HybridRetrievalConfig,
  RetrievalDiagnostics,
  RetrievalQueryInput,
  RetrievalResult,
  RetrievalSource,
} from "@/lib/retrieval/types";

export interface HybridRetrievalDeps {
  getAuthorizedKnowledgeBase: typeof getAuthorizedKnowledgeBase;
  verifyDocumentInKnowledgeBase: typeof verifyDocumentInKnowledgeBase;
  verifyDocumentsInKnowledgeBase: typeof verifyDocumentsInKnowledgeBase;
  retrieveDense: typeof retrieveRelevantChunks;
  searchKeyword: typeof searchKeywordChunks;
  embedQuery: (
    text: string,
    config: Partial<ReturnType<typeof resolveEmbeddingConfig>>,
  ) => Promise<{ status: string; vector: number[]; error?: string }>;
  config: Partial<HybridRetrievalConfig>;
  embeddingConfig: Partial<ReturnType<typeof resolveEmbeddingConfig>>;
}

const defaultDeps: HybridRetrievalDeps = {
  getAuthorizedKnowledgeBase,
  verifyDocumentInKnowledgeBase,
  verifyDocumentsInKnowledgeBase,
  retrieveDense: retrieveRelevantChunks,
  searchKeyword: searchKeywordChunks,
  embedQuery: async (text, config) => embedQueryText(text, { config }),
  config: {},
  embeddingConfig: {},
};

interface Timed<T> {
  durationMs: number;
  value: T;
}

async function time<T>(run: () => Promise<T>): Promise<Timed<T>> {
  const started = Date.now();
  const value = await run();
  return { durationMs: Date.now() - started, value };
}

function failureCode(error: unknown): string {
  if (error instanceof RetrievalError) return error.code;
  if (error instanceof z.ZodError) return "INVALID_CONFIG";
  return "INTERNAL_ERROR";
}

export async function hybridRetrieve(
  input: RetrievalQueryInput,
  overrides: Partial<HybridRetrievalDeps> = {},
): Promise<RetrievalResult> {
  const deps: HybridRetrievalDeps = { ...defaultDeps, ...overrides };
  const started = Date.now();

  let config: HybridRetrievalConfig;
  try {
    config = resolveHybridRetrievalConfig({
      ...deps.config,
      ...input.hybridConfig,
      ...(input.mode ? { mode: input.mode } : {}),
    });
  } catch {
    throw new RetrievalError("INVALID_CONFIG", "Invalid retrieval configuration", false);
  }

  const query = input.query.trim();
  if (query.length === 0 || query.length > config.maxQueryLength) {
    throw new RetrievalError("INVALID_QUERY", "Query must not be empty or too long", false);
  }
  if (!z.uuid().safeParse(input.knowledgeBaseId).success) {
    throw new RetrievalError("UNAUTHORIZED", "Knowledge base not found or not authorized", false);
  }

  const knowledgeBase = await deps.getAuthorizedKnowledgeBase(input.userId, input.knowledgeBaseId);
  if (!knowledgeBase) {
    throw new RetrievalError("UNAUTHORIZED", "Knowledge base not found or not authorized", false);
  }

  let filters: ResolvedRetrievalFilters;
  try {
    filters = resolveRetrievalFilters(input.filters, knowledgeBase.organizationId, knowledgeBase.id);
  } catch {
    throw new RetrievalError("INVALID_FILTER", "Invalid retrieval filters", false);
  }

  const requestedDocumentIds = mergedDocumentIds(filters);
  if (requestedDocumentIds.length > 0) {
    const allowed = await deps.verifyDocumentsInKnowledgeBase(
      requestedDocumentIds,
      knowledgeBase.id,
      knowledgeBase.organizationId,
    );
    if (allowed.length !== requestedDocumentIds.length) {
      throw new RetrievalError("UNAUTHORIZED", "Document not found in this knowledge base", false);
    }
  }

  const shouldDense = config.mode !== "keyword" && config.denseEnabled;
  const shouldKeyword = config.mode !== "dense" && config.keywordEnabled;
  if (!shouldDense && !shouldKeyword) {
    throw new RetrievalError("INVALID_CONFIG", "No retrieval method is enabled", false);
  }

  const diagnostics: RetrievalDiagnostics = {
    mode: config.mode,
    totalDurationMs: 0,
    dense: {
      attempted: shouldDense,
      succeeded: false,
      durationMs: 0,
      resultCount: 0,
      filteredOutCount: 0,
    },
    keyword: {
      attempted: shouldKeyword,
      succeeded: false,
      durationMs: 0,
      resultCount: 0,
      filteredOutCount: 0,
    },
    fusedCount: 0,
    degraded: false,
    failures: [],
  };

  const denseRetrievalConfig = {
    topK: config.denseTopK,
    maxTopK: config.denseTopK,
    maxQueryLength: config.maxQueryLength,
    ...(config.scoreThreshold !== undefined ? { scoreThreshold: config.scoreThreshold } : {}),
  };

  const [denseSettled, keywordSettled] = await Promise.allSettled([
    shouldDense
      ? time(() =>
          deps.retrieveDense(
            {
              userId: input.userId,
              query,
              knowledgeBaseId: knowledgeBase.id,
              filters,
              resolvedFilters: filters,
            },
            {
              getAuthorizedKnowledgeBase: async () => knowledgeBase,
              verifyDocumentInKnowledgeBase: async () => true,
              retrievalConfig: denseRetrievalConfig,
              embeddingConfig: deps.embeddingConfig,
              embedQuery: async (text, embeddingConfig) => {
                const embeddingStarted = Date.now();
                const embedded = await deps.embedQuery(text, embeddingConfig);
                diagnostics.embeddingDurationMs = Date.now() - embeddingStarted;
                return embedded;
              },
            },
          ),
        )
      : Promise.resolve(null),
    shouldKeyword
      ? time(() =>
          deps.searchKeyword({
            organizationId: knowledgeBase.organizationId,
            knowledgeBaseId: knowledgeBase.id,
            query,
            limit: config.keywordTopK,
            documentId: input.filters?.documentId,
            language: config.language,
          }),
        )
      : Promise.resolve(null),
  ]);

  const denseValue =
    denseSettled.status === "fulfilled" ? (denseSettled.value?.value ?? null) : null;
  const keywordValue =
    keywordSettled.status === "fulfilled" ? (keywordSettled.value?.value ?? null) : null;

  if (shouldDense) {
    if (denseSettled.status === "fulfilled" && denseValue && denseSettled.value) {
      diagnostics.dense.succeeded = true;
      diagnostics.dense.durationMs = denseSettled.value.durationMs;
      diagnostics.dense.resultCount = denseValue.results.length;
    } else {
      const code =
        denseSettled.status === "rejected" ? failureCode(denseSettled.reason) : "INTERNAL_ERROR";
      diagnostics.dense.failureCode = code;
      diagnostics.dense.durationMs =
        denseSettled.status === "rejected" ? Date.now() - started : 0;
      diagnostics.failures.push({ method: "dense", code });
      if (code === "EMBEDDING_FAILED") {
        diagnostics.failures.push({ method: "embedding", code });
      }
      logRetrievalFailure(code === "EMBEDDING_FAILED" ? "embedding" : "dense", code, {
        knowledgeBaseId: knowledgeBase.id,
        organizationId: knowledgeBase.organizationId,
      });
    }
  }

  if (shouldKeyword) {
    if (keywordSettled.status === "fulfilled" && keywordValue && keywordSettled.value) {
      diagnostics.keyword.succeeded = true;
      diagnostics.keyword.durationMs = keywordSettled.value.durationMs;
      diagnostics.keyword.resultCount = keywordValue.results.length;
    } else {
      const code =
        keywordSettled.status === "rejected" ? failureCode(keywordSettled.reason) : "INTERNAL_ERROR";
      diagnostics.keyword.failureCode = code;
      diagnostics.keyword.durationMs =
        keywordSettled.status === "rejected" ? Date.now() - started : 0;
      diagnostics.failures.push({ method: "keyword", code });
      logRetrievalFailure("keyword", code, {
        knowledgeBaseId: knowledgeBase.id,
        organizationId: knowledgeBase.organizationId,
      });
    }
  }

  diagnostics.degraded = diagnostics.failures.length > 0;
  diagnostics.totalDurationMs = Date.now() - started;

  if (shouldDense && shouldKeyword && !denseValue && !keywordValue) {
    logHybridRetrieval({
      knowledgeBaseId: knowledgeBase.id,
      organizationId: knowledgeBase.organizationId,
      ...diagnostics,
    });
    throw new RetrievalError("SEARCH_FAILED", "All retrieval methods failed", true);
  }

  let results: RetrievalResult["results"];
  if (denseValue && keywordValue) {
    const rrfStarted = Date.now();
    results = fuseRrf({
      dense: denseValue.results,
      keyword: keywordValue.results,
      rrfConstant: config.rrfConstant,
      finalTopK: config.finalTopK,
    });
    diagnostics.rrfDurationMs = Date.now() - rrfStarted;
  } else {
    const fallback = denseValue?.results ?? keywordValue?.results ?? [];
    results = fallback.slice(0, config.finalTopK);
  }

  diagnostics.fusedCount = results.length;
  diagnostics.totalDurationMs = Date.now() - started;

  logHybridRetrieval({
    knowledgeBaseId: knowledgeBase.id,
    organizationId: knowledgeBase.organizationId,
    ...diagnostics,
  });

  return { results, diagnostics };
}
