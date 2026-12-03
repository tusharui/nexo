import { z } from "zod";
import type { QueryRewriteConfig } from "@/lib/query-rewriting/types";

export const queryRewriteConfigSchema = z.object({
  enabled: z.boolean(),
  model: z.string().trim().min(1).max(200),
  temperature: z.number().min(0).max(2),
  maxOutputTokens: z.number().int().positive().max(2048),
  requestTimeoutMs: z.number().int().positive().max(60_000),
  maxQueryLength: z.number().int().positive().max(10_000),
  maxAdditionalQueries: z.number().int().nonnegative().max(10),
  maxSearchQueries: z.number().int().positive().max(10),
  maxHistoryMessages: z.number().int().nonnegative().max(50),
  maxHistoryCharacters: z.number().int().positive().max(50_000),
  enableExpansion: z.boolean(),
  nearDuplicateThreshold: z.number().min(0.5).max(1),
  inputCostPerMillionTokens: z.number().nonnegative(),
  outputCostPerMillionTokens: z.number().nonnegative(),
});

function envBool(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  return raw !== "false" && raw !== "0";
}

function envInt(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

function envNumber(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

export const defaultQueryRewriteConfig: QueryRewriteConfig = {
  enabled: envBool("NEXO_QUERY_REWRITING_ENABLED", true),
  model:
    process.env.GEMINI_QUERY_REWRITE_MODEL ??
    process.env.GEMINI_GENERATION_MODEL ??
    "gemini-4-hydrogen",
  temperature: 0,
  maxOutputTokens: envInt("NEXO_QUERY_REWRITE_MAX_OUTPUT_TOKENS", 512, 64, 2048),
  requestTimeoutMs: envInt("NEXO_QUERY_REWRITE_TIMEOUT_MS", 8000, 500, 60_000),
  maxQueryLength: envInt("NEXO_QUERY_REWRITE_MAX_QUERY_LENGTH", 1000, 1, 10_000),
  maxAdditionalQueries: envInt("NEXO_QUERY_REWRITE_MAX_ADDITIONAL", 3, 0, 10),
  maxSearchQueries: envInt("NEXO_QUERY_REWRITE_MAX_SEARCH_QUERIES", 4, 1, 10),
  maxHistoryMessages: envInt("NEXO_QUERY_REWRITE_MAX_HISTORY_MESSAGES", 6, 0, 50),
  maxHistoryCharacters: envInt("NEXO_QUERY_REWRITE_MAX_HISTORY_CHARACTERS", 4000, 200, 50_000),
  enableExpansion: envBool("NEXO_QUERY_REWRITE_EXPANSION", true),
  nearDuplicateThreshold: envNumber("NEXO_QUERY_REWRITE_DUPLICATE_THRESHOLD", 0.85, 0.5, 1),
  inputCostPerMillionTokens: envNumber(
    "NEXO_QUERY_REWRITE_INPUT_COST_PER_MILLION",
    0.1,
    0,
    1000,
  ),
  outputCostPerMillionTokens: envNumber(
    "NEXO_QUERY_REWRITE_OUTPUT_COST_PER_MILLION",
    0.4,
    0,
    1000,
  ),
};

export function resolveQueryRewriteConfig(
  overrides: Partial<QueryRewriteConfig> = {},
): QueryRewriteConfig {
  return queryRewriteConfigSchema.parse({ ...defaultQueryRewriteConfig, ...overrides });
}
