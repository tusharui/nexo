import type { QueryType } from "@/lib/query-rewriting/types";

export interface QueryRewriteLogFields {
  queryType: QueryType;
  durationMs?: number;
  model?: string;
  usedFallback?: boolean;
  fallbackReason?: string;
  additionalQueries?: number;
  promptTokens?: number;
  completionTokens?: number;
  estimatedCostUsd?: number;
}

export function logQueryRewrite(
  event: "started" | "completed" | "fallback" | "skipped" | "failed",
  fields: QueryRewriteLogFields,
): void {
  const payload = {
    event: `query_rewrite.${event}`,
    queryType: fields.queryType,
    durationMs: fields.durationMs ?? null,
    model: fields.model ?? null,
    usedFallback: fields.usedFallback ?? false,
    fallbackReason: fields.fallbackReason ?? null,
    additionalQueries: fields.additionalQueries ?? 0,
    promptTokens: fields.promptTokens ?? null,
    completionTokens: fields.completionTokens ?? null,
    estimatedCostUsd: fields.estimatedCostUsd ?? null,
    timestamp: new Date().toISOString(),
  };
  if (event === "failed" || event === "fallback") {
    console.warn(JSON.stringify(payload));
    return;
  }
  console.info(JSON.stringify(payload));
}
