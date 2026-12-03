import { randomUUID } from "node:crypto";
import { resolveQueryEngineConfig } from "@/lib/query/config";
import type { TokenUsage } from "@/lib/generation/types";

export interface QueryMetrics {
  requestId: string;
  userId: string;
  organizationId: string;
  knowledgeBaseId: string;
  totalMs: number;
  rewriteMs: number | null;
  retrievalMs: number | null;
  rerankMs: number | null;
  contextMs: number | null;
  llmFirstTokenMs: number | null;
  generationMs: number | null;
  candidateCount: number;
  contextPassageCount: number;
  usage: TokenUsage | null;
  cacheHit: boolean;
  failed: boolean;
  promptVersion: string;
  queryType: string;
}

const aggregates = {
  total: 0,
  failures: 0,
  cacheHits: 0,
  totalDurationMs: 0,
};

export class QueryMetricsCollector {
  readonly requestId = randomUUID();
  private readonly startedAt: number;
  private readonly marks = new Map<string, number>();
  private readonly config = resolveQueryEngineConfig();

  constructor(
    private readonly scope: {
      userId: string;
      organizationId: string;
      knowledgeBaseId: string;
      queryType: string;
      promptVersion: string;
    },
  ) {
    this.startedAt = Date.now();
  }

  mark(stage: string): void {
    this.marks.set(stage, Date.now());
  }

  duration(stage: string): number | null {
    const at = this.marks.get(stage);
    if (at === undefined) return null;
    const end = this.marks.get(`${stage}:end`) ?? Date.now();
    return Math.max(0, end - at);
  }

  end(stage: string): void {
    this.marks.set(`${stage}:end`, Date.now());
  }

  finalize(input: {
    candidateCount: number;
    contextPassageCount: number;
    usage?: TokenUsage;
    cacheHit?: boolean;
    failed?: boolean;
  }): QueryMetrics {
    const totalMs = Math.max(0, Date.now() - this.startedAt);
    const metrics: QueryMetrics = {
      requestId: this.requestId,
      userId: this.scope.userId,
      organizationId: this.scope.organizationId,
      knowledgeBaseId: this.scope.knowledgeBaseId,
      totalMs,
      rewriteMs: this.duration("rewrite"),
      retrievalMs: this.duration("retrieval"),
      rerankMs: this.duration("rerank"),
      contextMs: this.duration("context"),
      llmFirstTokenMs: this.duration("firstToken"),
      generationMs: this.duration("generation"),
      candidateCount: input.candidateCount,
      contextPassageCount: input.contextPassageCount,
      usage: input.usage ?? null,
      cacheHit: input.cacheHit ?? false,
      failed: input.failed ?? false,
      promptVersion: this.scope.promptVersion,
      queryType: this.scope.queryType,
    };

    aggregates.total += 1;
    if (metrics.failed) aggregates.failures += 1;
    if (metrics.cacheHit) aggregates.cacheHits += 1;
    aggregates.totalDurationMs += totalMs;
    this.log(metrics);
    return metrics;
  }

  private log(metrics: QueryMetrics): void {
    if (!this.config.NEXO_QUERY_METRICS_ENABLED) return;
    console.log(
      JSON.stringify({
        event: "query.execution",
        ...metrics,
        timestamp: new Date().toISOString(),
      }),
    );
  }
}

export function getQueryMetricsSummary() {
  return {
    ...aggregates,
    failureRate: aggregates.total === 0 ? 0 : aggregates.failures / aggregates.total,
    cacheHitRate: aggregates.total === 0 ? 0 : aggregates.cacheHits / aggregates.total,
    averageDurationMs: aggregates.total === 0 ? 0 : aggregates.totalDurationMs / aggregates.total,
  };
}

export function resetQueryMetrics(): void {
  aggregates.total = 0;
  aggregates.failures = 0;
  aggregates.cacheHits = 0;
  aggregates.totalDurationMs = 0;
}
