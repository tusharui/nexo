export interface RetrievalRun {
  queryId: string;
  retrievedChunkIds: string[];
  relevantChunkIds: string[];
  gradedRelevance?: Record<string, number>;
}

export interface RetrievalMetrics {
  k: number;
  precisionAtK: number;
  recallAtK: number;
  hitRateAtK: number;
  mrr: number;
  ndcgAtK: number;
  runCount: number;
  perQuery: Array<{
    queryId: string;
    precisionAtK: number;
    recallAtK: number;
    hitAtK: number;
    reciprocalRank: number;
    ndcgAtK: number;
  }>;
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function dcg(gains: number[]): number {
  return gains.reduce((sum, gain, index) => sum + gain / Math.log2(index + 2), 0);
}

export function precisionAtK(
  retrieved: string[],
  relevant: string[],
  k: number,
): number {
  if (k <= 0) return 0;
  const top = retrieved.slice(0, k);
  const matches = top.filter((id) => relevant.includes(id)).length;
  return matches / k;
}

export function recallAtK(
  retrieved: string[],
  relevant: string[],
  k: number,
): number {
  if (relevant.length === 0) return 0;
  const top = retrieved.slice(0, k);
  const matches = top.filter((id) => relevant.includes(id)).length;
  return matches / relevant.length;
}

export function hitRateAtK(
  retrieved: string[],
  relevant: string[],
  k: number,
): number {
  const top = retrieved.slice(0, k);
  return top.some((id) => relevant.includes(id)) ? 1 : 0;
}

export function reciprocalRank(retrieved: string[], relevant: string[]): number {
  const index = retrieved.findIndex((id) => relevant.includes(id));
  return index >= 0 ? 1 / (index + 1) : 0;
}

export function ndcgAtK(
  retrieved: string[],
  graded: Record<string, number>,
  k: number,
): number {
  const gains = retrieved
    .slice(0, k)
    .map((id) => Math.max(0, graded[id] ?? 0));
  const ideal = Object.values(graded)
    .map((value) => Math.max(0, value))
    .sort((a, b) => b - a)
    .slice(0, k);
  const idealDcg = dcg(ideal);
  if (idealDcg === 0) return 0;
  return Math.min(1, dcg(gains) / idealDcg);
}

export function evaluateRetrieval(
  runs: RetrievalRun[],
  k = 5,
): RetrievalMetrics {
  const perQuery = runs.map((run) => {
    const graded =
      run.gradedRelevance ??
      Object.fromEntries(run.relevantChunkIds.map((id) => [id, 1]));
    return {
      queryId: run.queryId,
      precisionAtK: precisionAtK(run.retrievedChunkIds, run.relevantChunkIds, k),
      recallAtK: recallAtK(run.retrievedChunkIds, run.relevantChunkIds, k),
      hitAtK: hitRateAtK(run.retrievedChunkIds, run.relevantChunkIds, k),
      reciprocalRank: reciprocalRank(run.retrievedChunkIds, run.relevantChunkIds),
      ndcgAtK: ndcgAtK(run.retrievedChunkIds, graded, k),
    };
  });

  return {
    k,
    precisionAtK: average(perQuery.map((entry) => entry.precisionAtK)),
    recallAtK: average(perQuery.map((entry) => entry.recallAtK)),
    hitRateAtK: average(perQuery.map((entry) => entry.hitAtK)),
    mrr: average(perQuery.map((entry) => entry.reciprocalRank)),
    ndcgAtK: average(perQuery.map((entry) => entry.ndcgAtK)),
    runCount: runs.length,
    perQuery,
  };
}
