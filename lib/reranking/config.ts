import { z } from "zod";
import type { RerankConfig, RerankProviderName } from "@/lib/reranking/types";

export const rerankProviderSchema = z.enum(["cohere"]);

export const rerankConfigSchema = z
  .object({
    enabled: z.boolean(),
    provider: rerankProviderSchema,
    model: z.string().trim().min(1).max(200),
    topN: z.number().int().positive().max(20),
    maxCandidates: z.number().int().positive().max(20),
    maxQueryCharacters: z.number().int().positive().max(10_000),
    maxDocumentCharacters: z.number().int().positive().max(20_000),
    maxTokensPerDocument: z.number().int().positive().max(4096),
    timeoutMs: z.number().int().positive().max(60_000),
    maxRetries: z.number().int().nonnegative().max(5),
    retryDelayMs: z.number().int().positive().max(30_000),
    baseUrl: z.url(),
    searchCostPerThousandUnits: z.number().nonnegative(),
    inputCostPerMillionTokens: z.number().nonnegative(),
    outputCostPerMillionTokens: z.number().nonnegative(),
  })
  .refine((config) => config.topN <= config.maxCandidates, {
    message: "topN must not exceed maxCandidates",
    path: ["topN"],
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

function envProvider(name: string, fallback: RerankProviderName): RerankProviderName {
  const parsed = rerankProviderSchema.safeParse(process.env[name]);
  return parsed.success ? parsed.data : fallback;
}

export const defaultRerankConfig: RerankConfig = {
  enabled: envBool("NEXO_RERANKING_ENABLED", false),
  provider: envProvider("NEXO_RERANK_PROVIDER", "cohere"),
  model: process.env.NEXO_RERANK_MODEL ?? "rerank-v4.0-fast",
  topN: envInt("NEXO_RERANK_TOP_N", 5, 1, 20),
  maxCandidates: envInt("NEXO_RERANK_MAX_CANDIDATES", 20, 1, 20),
  maxQueryCharacters: envInt("NEXO_RERANK_MAX_QUERY_CHARACTERS", 1000, 1, 10_000),
  maxDocumentCharacters: envInt("NEXO_RERANK_MAX_DOCUMENT_CHARACTERS", 4000, 100, 20_000),
  maxTokensPerDocument: envInt("NEXO_RERANK_MAX_TOKENS_PER_DOC", 1024, 128, 4096),
  timeoutMs: envInt("NEXO_RERANK_TIMEOUT_MS", 4000, 250, 60_000),
  maxRetries: envInt("NEXO_RERANK_MAX_RETRIES", 1, 0, 5),
  retryDelayMs: envInt("NEXO_RERANK_RETRY_DELAY_MS", 250, 10, 30_000),
  baseUrl: process.env.NEXO_RERANK_BASE_URL ?? "https://api.cohere.com",
  searchCostPerThousandUnits: envNumber(
    "NEXO_RERANK_SEARCH_COST_PER_THOUSAND",
    2,
    0,
    10_000,
  ),
  inputCostPerMillionTokens: envNumber(
    "NEXO_RERANK_INPUT_COST_PER_MILLION",
    0,
    0,
    10_000,
  ),
  outputCostPerMillionTokens: envNumber(
    "NEXO_RERANK_OUTPUT_COST_PER_MILLION",
    0,
    0,
    10_000,
  ),
};

export function resolveRerankConfig(overrides: Partial<RerankConfig> = {}): RerankConfig {
  return rerankConfigSchema.parse({ ...defaultRerankConfig, ...overrides });
}
