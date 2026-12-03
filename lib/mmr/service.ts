import { resolveEmbeddingConfig } from "@/lib/embeddings/config";
import { logMMR } from "@/lib/mmr/log";
import { defaultMMRConfig, resolveMMRConfig } from "@/lib/mmr/config";
import { getQdrantClient, getQdrantConfig } from "@/lib/qdrant/client";
import { toQdrantPointId } from "@/lib/qdrant/ids";
import type {
  MMRConfig,
  MMRDeps,
  MMRDiagnostics,
  MMRInput,
  MMRResult,
} from "@/lib/mmr/types";
import type { RetrievedChunk } from "@/lib/retrieval/types";

interface ScoredCandidate {
  chunk: RetrievedChunk;
  index: number;
  vector: number[];
  querySimilarity: number;
}

function readVector(value: unknown): number[] | null {
  if (Array.isArray(value)) {
    if (value.length === 0 || !value.every((item) => typeof item === "number")) return null;
    return value;
  }
  if (value && typeof value === "object") {
    const candidate = Object.values(value as Record<string, unknown>)[0];
    if (Array.isArray(candidate)) {
      if (candidate.length === 0 || !candidate.every((item) => typeof item === "number")) {
        return null;
      }
      return candidate;
    }
  }
  return null;
}

function isValidVector(vector: number[], dimensions?: number): boolean {
  if (!Number.isFinite(vector.length) || vector.length === 0) return false;
  if (dimensions !== undefined && vector.length !== dimensions) return false;
  return vector.every((value) => Number.isFinite(value));
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || b.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let index = 0; index < a.length; index += 1) {
    const left = a[index]!;
    const right = b[index]!;
    if (!Number.isFinite(left) || !Number.isFinite(right)) return 0;
    dot += left * right;
    normA += left * left;
    normB += right * right;
  }
  if (normA === 0 || normB === 0) return 0;
  const similarity = dot / (Math.sqrt(normA) * Math.sqrt(normB));
  if (!Number.isFinite(similarity)) return 0;
  return Math.max(-1, Math.min(1, similarity));
}

function dedupeCandidates(chunks: RetrievedChunk[]): RetrievedChunk[] {
  const seen = new Set<string>();
  const result: RetrievedChunk[] = [];
  for (const chunk of chunks) {
    if (!chunk.chunkId || seen.has(chunk.chunkId)) continue;
    seen.add(chunk.chunkId);
    result.push(chunk);
  }
  return result;
}

async function defaultFetchVectors(chunkIds: string[]): Promise<Map<string, number[]>> {
  if (chunkIds.length === 0) return new Map();
  const config = getQdrantConfig();
  const pointIdByChunkId = new Map(
    chunkIds.map((chunkId) => [toQdrantPointId(chunkId), chunkId] as const),
  );
  const records = await getQdrantClient().retrieve(config.collectionName, {
    ids: [...pointIdByChunkId.keys()],
    with_vector: true,
    with_payload: false,
  });
  const vectors = new Map<string, number[]>();
  for (const record of records) {
    const chunkId = pointIdByChunkId.get(String(record.id).toLowerCase());
    const vector = readVector(record.vector);
    if (chunkId && vector) vectors.set(chunkId, vector);
  }
  return vectors;
}

const defaultDeps: MMRDeps = {
  embedQuery: async (text, config) => {
    const { embedQueryText } = await import("@/lib/embeddings/service");
    return embedQueryText(text, { config });
  },
  fetchVectors: defaultFetchVectors,
  embeddingConfig: {},
};

function diagnosticsBase(
  config: MMRConfig,
  candidateCount: number,
  deduplicatedCount: number,
): MMRDiagnostics {
  return {
    enabled: config.enabled,
    attempted: false,
    lambda: config.lambda,
    candidateCount,
    deduplicatedCount,
    selectedCount: 0,
    validVectorCount: 0,
    missingVectorCount: 0,
    invalidVectorCount: 0,
    embeddingDurationMs: 0,
    vectorFetchDurationMs: 0,
    durationMs: 0,
    degraded: false,
    fallbackUsed: false,
  };
}

function buildFallback(
  chunks: RetrievedChunk[],
  topK: number,
  diagnostics: MMRDiagnostics,
  failureCode: string,
): MMRResult {
  const results = chunks.slice(0, topK);
  const resolved: MMRDiagnostics = {
    ...diagnostics,
    selectedCount: results.length,
    degraded: true,
    fallbackUsed: true,
    failureCode,
  };
  return { results, diagnostics: resolved };
}

export async function mmrSelect(
  input: MMRInput,
  overrides: Partial<MMRDeps> = {},
): Promise<MMRResult> {
  const deps: MMRDeps = { ...defaultDeps, ...overrides };
  const started = Date.now();
  const candidateCount = input.chunks.length;

  let config: MMRConfig;
  try {
    config = resolveMMRConfig(input.config);
  } catch {
    config = { ...defaultMMRConfig, enabled: false };
    const diagnostics = {
      ...diagnosticsBase(config, candidateCount, candidateCount),
      durationMs: Date.now() - started,
    };
    const result = buildFallback(
      dedupeCandidates(input.chunks),
      input.topK ?? config.finalTopK,
      diagnostics,
      "INVALID_CONFIG",
    );
    logMMR({
      knowledgeBaseId: input.knowledgeBaseId,
      organizationId: input.organizationId,
      diagnostics: result.diagnostics,
    });
    return result;
  }

  const deduplicated = dedupeCandidates(input.chunks);
  const requestedTopK = Math.min(
    Math.max(1, input.topK ?? config.finalTopK),
    Math.max(deduplicated.length, 1),
  );
  const base = diagnosticsBase(config, candidateCount, deduplicated.length);

  if (!config.enabled) {
    const results = deduplicated.slice(0, requestedTopK);
    const diagnostics = {
      ...base,
      selectedCount: results.length,
      durationMs: Date.now() - started,
    };
    logMMR({
      knowledgeBaseId: input.knowledgeBaseId,
      organizationId: input.organizationId,
      diagnostics,
    });
    return { results, diagnostics };
  }

  if (deduplicated.length === 0) {
    const diagnostics = { ...base, durationMs: Date.now() - started };
    logMMR({
      knowledgeBaseId: input.knowledgeBaseId,
      organizationId: input.organizationId,
      diagnostics,
    });
    return { results: [], diagnostics };
  }

  let queryVector = input.queryVector;
  if (!queryVector) {
    const embeddingStarted = Date.now();
    try {
      const embeddingConfig = resolveEmbeddingConfig(deps.embeddingConfig);
      const embedded = await deps.embedQuery(input.query, embeddingConfig);
      base.embeddingDurationMs = Date.now() - embeddingStarted;
      if (embedded.status !== "SUCCESS" || !isValidVector(embedded.vector)) {
        const diagnostics = {
          ...base,
          attempted: true,
          durationMs: Date.now() - started,
        };
        const result = buildFallback(
          deduplicated,
          requestedTopK,
          diagnostics,
          "EMBEDDING_FAILED",
        );
        logMMR({
          knowledgeBaseId: input.knowledgeBaseId,
          organizationId: input.organizationId,
          diagnostics: result.diagnostics,
        });
        return result;
      }
      queryVector = embedded.vector;
    } catch {
      base.embeddingDurationMs = Date.now() - embeddingStarted;
      const diagnostics = {
        ...base,
        attempted: true,
        durationMs: Date.now() - started,
      };
      const result = buildFallback(
        deduplicated,
        requestedTopK,
        diagnostics,
        "EMBEDDING_FAILED",
      );
      logMMR({
        knowledgeBaseId: input.knowledgeBaseId,
        organizationId: input.organizationId,
        diagnostics: result.diagnostics,
      });
      return result;
    }
  }

  if (!isValidVector(queryVector)) {
    const diagnostics = {
      ...base,
      attempted: true,
      durationMs: Date.now() - started,
    };
    const result = buildFallback(
      deduplicated,
      requestedTopK,
      diagnostics,
      "INVALID_QUERY_VECTOR",
    );
    logMMR({
      knowledgeBaseId: input.knowledgeBaseId,
      organizationId: input.organizationId,
      diagnostics: result.diagnostics,
    });
    return result;
  }

  const dimensions = queryVector.length;
  const vectorStarted = Date.now();
  let vectorMap: Map<string, number[]>;
  try {
    vectorMap = await deps.fetchVectors(deduplicated.map((chunk) => chunk.chunkId));
  } catch {
    base.vectorFetchDurationMs = Date.now() - vectorStarted;
    const diagnostics = {
      ...base,
      attempted: true,
      durationMs: Date.now() - started,
    };
    const result = buildFallback(
      deduplicated,
      requestedTopK,
      diagnostics,
      "VECTOR_FETCH_FAILED",
    );
    logMMR({
      knowledgeBaseId: input.knowledgeBaseId,
      organizationId: input.organizationId,
      diagnostics: result.diagnostics,
    });
    return result;
  }
  base.vectorFetchDurationMs = Date.now() - vectorStarted;

  const valid: ScoredCandidate[] = [];
  const invalid: RetrievedChunk[] = [];
  let missingVectorCount = 0;
  let invalidVectorCount = 0;

  deduplicated.forEach((chunk, index) => {
    const vector = vectorMap.get(chunk.chunkId);
    if (!vector) {
      missingVectorCount += 1;
      invalid.push(chunk);
      return;
    }
    if (!isValidVector(vector, dimensions)) {
      invalidVectorCount += 1;
      invalid.push(chunk);
      return;
    }
    valid.push({
      chunk,
      index,
      vector,
      querySimilarity: cosineSimilarity(vector, queryVector),
    });
  });

  base.validVectorCount = valid.length;
  base.missingVectorCount = missingVectorCount;
  base.invalidVectorCount = invalidVectorCount;
  base.attempted = true;

  if (valid.length === 0) {
    const diagnostics = {
      ...base,
      durationMs: Date.now() - started,
    };
    const result = buildFallback(
      deduplicated,
      requestedTopK,
      diagnostics,
      "NO_VALID_VECTORS",
    );
    logMMR({
      knowledgeBaseId: input.knowledgeBaseId,
      organizationId: input.organizationId,
      diagnostics: result.diagnostics,
    });
    return result;
  }

  const remaining = [...valid];
  const selected: Array<ScoredCandidate & { redundancy: number; mmrScore: number }> = [];

  while (remaining.length > 0 && selected.length < requestedTopK) {
    let bestIndex = 0;
    let best:
      | (ScoredCandidate & { redundancy: number; mmrScore: number })
      | undefined;

    for (let index = 0; index < remaining.length; index += 1) {
      const candidate = remaining[index]!;
      let redundancy = 0;
      if (selected.length > 0) {
        for (const chosen of selected) {
          redundancy = Math.max(
            redundancy,
            cosineSimilarity(candidate.vector, chosen.vector),
          );
        }
      }
      const mmrScore =
        config.lambda * candidate.querySimilarity - (1 - config.lambda) * redundancy;
      const scored = { ...candidate, redundancy, mmrScore };

      if (
        !best ||
        mmrScore > best.mmrScore ||
        (mmrScore === best.mmrScore &&
          candidate.querySimilarity > best.querySimilarity) ||
        (mmrScore === best.mmrScore &&
          candidate.querySimilarity === best.querySimilarity &&
          candidate.chunk.score > best.chunk.score) ||
        (mmrScore === best.mmrScore &&
          candidate.querySimilarity === best.querySimilarity &&
          candidate.chunk.score === best.chunk.score &&
          candidate.index < best.index)
      ) {
        best = scored;
        bestIndex = index;
      }
    }

    if (!best) break;
    selected.push(best);
    remaining.splice(bestIndex, 1);
  }

  const results: RetrievedChunk[] = selected.map((candidate, index) => ({
    ...candidate.chunk,
    mmr: {
      score: candidate.mmrScore,
      rank: index + 1,
      lambda: config.lambda,
      querySimilarity: candidate.querySimilarity,
      redundancy: candidate.redundancy,
      previousRank: candidate.index + 1,
      previousScore: candidate.chunk.score,
    },
  }));

  if (results.length < requestedTopK && invalid.length > 0) {
    const seen = new Set(results.map((chunk) => chunk.chunkId));
    for (const chunk of invalid) {
      if (results.length >= requestedTopK) break;
      if (seen.has(chunk.chunkId)) continue;
      seen.add(chunk.chunkId);
      results.push(chunk);
    }
  }

  const degraded = missingVectorCount > 0 || invalidVectorCount > 0;
  const diagnostics: MMRDiagnostics = {
    ...base,
    selectedCount: results.length,
    durationMs: Date.now() - started,
    degraded,
  };

  logMMR({
    knowledgeBaseId: input.knowledgeBaseId,
    organizationId: input.organizationId,
    diagnostics,
  });

  return { results, diagnostics };
}
