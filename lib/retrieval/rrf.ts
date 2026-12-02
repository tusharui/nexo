import type { RetrievedChunk, RetrievalSource } from "@/lib/retrieval/types";

export interface RrfOptions {
  dense?: RetrievedChunk[];
  keyword?: RetrievedChunk[];
  rrfConstant?: number;
  finalTopK?: number;
}

interface FusedEntry {
  chunk: RetrievedChunk;
  fusedScore: number;
  order: number;
}

export const DEFAULT_RRF_CONSTANT = 60;

/**
 * Reciprocal Rank Fusion. Ranks are 1-based positions in each input list and
 * scores from different systems are never combined directly. The result is
 * deterministic: fused score descending, then first-seen order (dense first).
 */
export function fuseRrf(options: RrfOptions): RetrievedChunk[] {
  const dense = options.dense ?? [];
  const keyword = options.keyword ?? [];
  const constant = options.rrfConstant ?? DEFAULT_RRF_CONSTANT;
  const finalTopK = options.finalTopK ?? 5;

  if (!Number.isFinite(constant) || constant <= 0) {
    throw new RangeError("rrfConstant must be a positive number");
  }
  if (!Number.isInteger(finalTopK) || finalTopK <= 0) {
    throw new RangeError("finalTopK must be a positive integer");
  }

  const merged = new Map<string, FusedEntry>();
  let order = 0;

  const addRanked = (chunks: RetrievedChunk[], source: RetrievalSource) => {
    const seen = new Set<string>();
    for (const [index, item] of chunks.entries()) {
      if (!item.chunkId || seen.has(item.chunkId)) continue;
      seen.add(item.chunkId);

      const rank = index + 1;
      const contribution = 1 / (constant + rank);
      const existing = merged.get(item.chunkId);

      if (!existing) {
        merged.set(item.chunkId, {
          chunk: {
            ...item,
            score: contribution,
            retrievalSource: source,
            matchedSources: [source],
            originalRank: rank,
            originalScore: item.score,
            dense: source === "dense" ? { rank, score: item.score } : item.dense,
            keyword: source === "keyword" ? { rank, score: item.score } : item.keyword,
          },
          fusedScore: contribution,
          order: order++,
        });
        continue;
      }

      existing.fusedScore += contribution;
      const chunk = existing.chunk;
      if (!chunk.matchedSources.includes(source)) {
        chunk.matchedSources = [...chunk.matchedSources, source];
      }
      if (source === "dense") {
        chunk.dense = { rank, score: item.score };
      } else {
        chunk.keyword = { rank, score: item.score };
      }
      if (rank < chunk.originalRank) {
        chunk.originalRank = rank;
        chunk.originalScore = item.score;
        chunk.retrievalSource = source;
      }
      // Prefer content/metadata from the first (higher-ranked) contribution.
    }
  };

  addRanked(dense, "dense");
  addRanked(keyword, "keyword");

  return [...merged.values()]
    .sort((a, b) => b.fusedScore - a.fusedScore || a.order - b.order)
    .slice(0, finalTopK)
    .map((entry) => ({ ...entry.chunk, score: entry.fusedScore }));
}
