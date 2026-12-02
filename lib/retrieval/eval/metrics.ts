export interface EvalRun {
  query: string;
  retrievedChunkIds: string[];
  relevantChunkIds: string[];
}

export interface EvalMetrics {
  recallAt5: number;
  recallAt10: number;
  precisionAt5: number;
  mrr: number;
  ndcgAt5: number;
}

function intersection(a: string[], b: string[]): Set<string> {
  const relevant = new Set(b);
  return new Set(a.filter((id) => relevant.has(id)));
}

function dcg(relevances: number[]): number {
  return relevances.reduce((sum, gain, index) => sum + gain / Math.log2(index + 2), 0);
}

export function evaluateRuns(runs: EvalRun[]): EvalMetrics {
  if (runs.length === 0) {
    return { recallAt5: 0, recallAt10: 0, precisionAt5: 0, mrr: 0, ndcgAt5: 0 };
  }

  let recall5 = 0;
  let recall10 = 0;
  let precision5 = 0;
  let reciprocalRank = 0;
  let ndcg5 = 0;

  for (const run of runs) {
    const relevantCount = new Set(run.relevantChunkIds).size;
    const top5 = run.retrievedChunkIds.slice(0, 5);
    const top10 = run.retrievedChunkIds.slice(0, 10);
    const hits5 = intersection(top5, run.relevantChunkIds).size;
    const hits10 = intersection(top10, run.relevantChunkIds).size;

    recall5 += relevantCount === 0 ? 0 : hits5 / relevantCount;
    recall10 += relevantCount === 0 ? 0 : hits10 / relevantCount;
    precision5 += hits5 / 5;

    const firstHit = run.retrievedChunkIds.findIndex((id) =>
      run.relevantChunkIds.includes(id),
    );
    reciprocalRank += firstHit >= 0 ? 1 / (firstHit + 1) : 0;

    const gains = top5.map((id) => (run.relevantChunkIds.includes(id) ? 1 : 0));
    const ideal = Array.from({ length: Math.min(5, relevantCount) }, () => 1);
    const idealDcg = dcg(ideal);
    ndcg5 += idealDcg === 0 ? 0 : dcg(gains) / idealDcg;
  }

  const total = runs.length;
  return {
    recallAt5: recall5 / total,
    recallAt10: recall10 / total,
    precisionAt5: precision5 / total,
    mrr: reciprocalRank / total,
    ndcgAt5: ndcg5 / total,
  };
}
