import {
  evaluateRuns,
  type EvalMetrics,
  type EvalRun,
} from "@/lib/retrieval/eval/metrics";

export interface RerankEvalRun extends EvalRun {
  latencyMs: number;
  costUsd: number;
}

export interface RerankEvalSummary {
  metrics: EvalMetrics;
  averageLatencyMs: number;
  averageCostUsd: number;
  totalCostUsd: number;
}

export function summarizeRerankRuns(runs: RerankEvalRun[]): RerankEvalSummary {
  const metrics = evaluateRuns(runs);
  const count = runs.length || 1;
  const totalLatencyMs = runs.reduce((sum, run) => sum + run.latencyMs, 0);
  const totalCostUsd = runs.reduce((sum, run) => sum + run.costUsd, 0);

  return {
    metrics,
    averageLatencyMs: totalLatencyMs / count,
    averageCostUsd: totalCostUsd / count,
    totalCostUsd,
  };
}
