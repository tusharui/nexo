import { z } from "zod";
import type { TokenUsage } from "@/lib/generation/types";

export interface CostRates {
  embeddingPerMillionTokens: number;
  generationInputPerMillionTokens: number;
  generationOutputPerMillionTokens: number;
}

const ratesSchema = z.object({
  NEXO_COST_EMBEDDING_PER_MILLION: z.coerce.number().nonnegative().default(0.15),
  NEXO_COST_INPUT_PER_MILLION: z.coerce.number().nonnegative().default(0.5),
  NEXO_COST_OUTPUT_PER_MILLION: z.coerce.number().nonnegative().default(1.5),
});

export function resolveCostRates(env: Record<string, string | undefined> = process.env): CostRates {
  const rates = ratesSchema.parse(env);
  return {
    embeddingPerMillionTokens: rates.NEXO_COST_EMBEDDING_PER_MILLION,
    generationInputPerMillionTokens: rates.NEXO_COST_INPUT_PER_MILLION,
    generationOutputPerMillionTokens: rates.NEXO_COST_OUTPUT_PER_MILLION,
  };
}

export type CostEventType =
  | "embedding"
  | "generation"
  | "query"
  | "document"
  | "chunk"
  | "retry"
  | "cache_hit";

interface CostEvent {
  type: CostEventType;
  at: number;
  tokens?: TokenUsage;
  count: number;
}

const events: CostEvent[] = [];

export function recordCostEvent(
  type: CostEventType,
  count = 1,
  tokens?: TokenUsage,
): void {
  events.push({ type, count, tokens, at: Date.now() });
  if (events.length > 10_000) events.splice(0, events.length - 10_000);
}

export function recordEmbeddingUsage(tokens?: TokenUsage, count = 1): void {
  recordCostEvent("embedding", count, tokens);
}

export function recordGenerationUsage(usage: TokenUsage): void {
  recordCostEvent("generation", 1, usage);
}

export function recordDocumentProcessed(chunks: number): void {
  recordCostEvent("document", 1);
  recordCostEvent("chunk", chunks);
}

export function recordQuery(cacheHit: boolean): void {
  recordCostEvent("query", 1);
  if (cacheHit) recordCostEvent("cache_hit", 1);
}

export function recordRetry(): void {
  recordCostEvent("retry", 1);
}

export function estimateCostUsd(rates: CostRates = resolveCostRates()): number {
  return events.reduce((sum, event) => {
    if (!event.tokens) return sum;
    if (event.type === "embedding") {
      const total = event.tokens.totalTokens;
      return sum + (total / 1_000_000) * rates.embeddingPerMillionTokens;
    }
    if (event.type === "generation") {
      const input = (event.tokens.promptTokens / 1_000_000) * rates.generationInputPerMillionTokens;
      const output =
        (event.tokens.completionTokens / 1_000_000) *
        rates.generationOutputPerMillionTokens;
      return sum + input + output;
    }
    return sum;
  }, 0);
}

export function getCostSummary(env: Record<string, string | undefined> = process.env) {
  const rates = resolveCostRates(env);
  const count = (type: CostEventType) =>
    events.filter((event) => event.type === type).reduce((sum, event) => sum + event.count, 0);
  const documents = count("document");
  const queries = count("query");
  const totalCost = estimateCostUsd(rates);

  return {
    rates,
    events: events.length,
    embeddingRequests: count("embedding"),
    generationRequests: count("generation"),
    documentsProcessed: documents,
    chunksGenerated: count("chunk"),
    queries,
    cacheHits: count("cache_hit"),
    cacheHitRate: queries === 0 ? 0 : count("cache_hit") / queries,
    retries: count("retry"),
    estimatedCostUsd: totalCost,
    estimatedCostPerDocumentUsd: documents === 0 ? 0 : totalCost / documents,
    estimatedCostPerQueryUsd: queries === 0 ? 0 : totalCost / queries,
  };
}

export function clearCostEvents(): void {
  events.length = 0;
}
