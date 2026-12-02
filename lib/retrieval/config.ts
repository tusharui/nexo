import { z } from "zod";
import type {
  HybridRetrievalConfig,
  KeywordLanguage,
  RetrievalConfig,
  RetrievalMode,
} from "@/lib/retrieval/types";

export const retrievalConfigSchema = z
  .object({
    topK: z.number().int().positive().max(20),
    maxTopK: z.number().int().positive().max(100),
    scoreThreshold: z.number().min(-1).max(1).optional(),
    maxQueryLength: z.number().int().positive().max(10_000),
  })
  .refine((config) => config.topK <= config.maxTopK, {
    message: "topK must not exceed maxTopK",
    path: ["topK"],
  });

export const defaultRetrievalConfig: RetrievalConfig = {
  topK: 5,
  maxTopK: 20,
  maxQueryLength: 1000,
};

export function resolveRetrievalConfig(
  overrides: Partial<RetrievalConfig> = {},
): RetrievalConfig {
  return retrievalConfigSchema.parse({ ...defaultRetrievalConfig, ...overrides });
}

export const retrievalModeSchema = z.enum(["hybrid", "dense", "keyword"]);
export const keywordLanguageSchema = z.enum(["english", "simple"]);

export const hybridRetrievalConfigSchema = z
  .object({
    mode: retrievalModeSchema,
    denseTopK: z.number().int().positive().max(20),
    keywordTopK: z.number().int().positive().max(100),
    finalTopK: z.number().int().positive().max(20),
    rrfConstant: z.number().int().positive().max(1000),
    denseEnabled: z.boolean(),
    keywordEnabled: z.boolean(),
    maxQueryLength: z.number().int().positive().max(10_000),
    scoreThreshold: z.number().min(-1).max(1).optional(),
    language: keywordLanguageSchema,
  })
  .refine((config) => config.finalTopK <= Math.max(config.denseTopK, config.keywordTopK), {
    message: "finalTopK must not exceed the largest per-method topK",
    path: ["finalTopK"],
  });

function envInt(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

function envMode(name: string, fallback: RetrievalMode): RetrievalMode {
  const raw = process.env[name];
  const parsed = retrievalModeSchema.safeParse(raw);
  return parsed.success ? parsed.data : fallback;
}

function envLanguage(name: string, fallback: KeywordLanguage): KeywordLanguage {
  const raw = process.env[name];
  const parsed = keywordLanguageSchema.safeParse(raw);
  return parsed.success ? parsed.data : fallback;
}

/** Environment values are normalized here; all values are still Zod-validated on resolve. */
export const defaultHybridRetrievalConfig: HybridRetrievalConfig = {
  mode: envMode("NEXO_RETRIEVAL_MODE", "hybrid"),
  denseTopK: envInt("NEXO_DENSE_TOP_K", 5, 1, 20),
  keywordTopK: envInt("NEXO_KEYWORD_TOP_K", 10, 1, 100),
  finalTopK: envInt("NEXO_FINAL_TOP_K", 5, 1, 20),
  rrfConstant: envInt("NEXO_RRF_CONSTANT", 60, 1, 1000),
  denseEnabled: process.env.NEXO_DENSE_ENABLED !== "false",
  keywordEnabled: process.env.NEXO_KEYWORD_ENABLED !== "false",
  maxQueryLength: envInt("NEXO_RETRIEVAL_MAX_QUERY_LENGTH", 1000, 1, 10_000),
  language: envLanguage("NEXO_FTS_LANGUAGE", "english"),
};

export function resolveHybridRetrievalConfig(
  overrides: Partial<HybridRetrievalConfig> = {},
): HybridRetrievalConfig {
  return hybridRetrievalConfigSchema.parse({
    ...defaultHybridRetrievalConfig,
    ...overrides,
  });
}
