import type { RetrievedChunk, RetrievalSource } from "@/lib/retrieval/types";

export interface RankedChunkList {
  chunks: RetrievedChunk[];
  source?: RetrievalSource;
  weight?: number;
}

export interface FuseRankedListsOptions {
  rankings: RankedChunkList[];
  rrfConstant?: number;
  finalTopK?: number;
}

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

function mergeSources(
  existing: RetrievedChunk,
  incoming: RetrievedChunk,
  source: RetrievalSource | undefined,
): void {
  const sources = new Set<RetrievalSource>([
    ...existing.matchedSources,
    ...incoming.matchedSources,
    ...(source ? [source] : []),
  ]);
  existing.matchedSources = [...sources];
}

export function fuseRankedLists(options: FuseRankedListsOptions): RetrievedChunk[] {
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

  for (const ranking of options.rankings) {
    const weight = ranking.weight ?? 1;
    if (!Number.isFinite(weight) || weight <= 0) {
      throw new RangeError("ranking weight must be a positive number");
    }

    const seen = new Set<string>();
    for (const [index, item] of ranking.chunks.entries()) {
      if (!item.chunkId || seen.has(item.chunkId)) continue;
      seen.add(item.chunkId);

      const rank = index + 1;
      const contribution = weight / (constant + rank);
      const existing = merged.get(item.chunkId);

      if (!existing) {
        merged.set(item.chunkId, {
          chunk: {
            ...item,
            score: contribution,
            retrievalSource: ranking.source ?? item.retrievalSource,
            matchedSources: [
              ...new Set([
                ...(item.matchedSources ?? []),
                ...(ranking.source ? [ranking.source] : []),
              ]),
            ],
            originalRank: rank,
            originalScore: item.score,
            matchedLists: 1,
            dense:
              (ranking.source ?? item.retrievalSource) === "dense"
                ? { rank, score: item.score }
                : item.dense,
            keyword:
              (ranking.source ?? item.retrievalSource) === "keyword"
                ? { rank, score: item.score }
                : item.keyword,
          },
          fusedScore: contribution,
          order: order++,
        });
        continue;
      }

      existing.fusedScore += contribution;
      const chunk = existing.chunk;
      mergeSources(chunk, item, ranking.source);
      chunk.matchedLists = (chunk.matchedLists ?? 1) + 1;

      if ((ranking.source ?? item.retrievalSource) === "dense" && !chunk.dense) {
        chunk.dense = { rank, score: item.score };
      }
      if ((ranking.source ?? item.retrievalSource) === "keyword" && !chunk.keyword) {
        chunk.keyword = { rank, score: item.score };
      }
      if (rank < chunk.originalRank) {
        chunk.originalRank = rank;
        chunk.originalScore = item.score;
        chunk.retrievalSource = ranking.source ?? item.retrievalSource;
      }
    }
  }

  return [...merged.values()]
    .sort((a, b) => b.fusedScore - a.fusedScore || a.order - b.order)
    .slice(0, finalTopK)
    .map((entry) => ({ ...entry.chunk, score: entry.fusedScore }));
}

export function fuseRrf(options: RrfOptions): RetrievedChunk[] {
  return fuseRankedLists({
    rankings: [
      { chunks: options.dense ?? [], source: "dense" },
      { chunks: options.keyword ?? [], source: "keyword" },
    ],
    ...(options.rrfConstant !== undefined ? { rrfConstant: options.rrfConstant } : {}),
    ...(options.finalTopK !== undefined ? { finalTopK: options.finalTopK } : {}),
  });
}
