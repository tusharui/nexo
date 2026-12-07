import { z } from "zod";
import type { EmbeddingConfig } from "@/lib/embeddings/types";

export const embeddingConfigSchema = z.object({
  model: z.string().min(1).default("gemini-embedding-001"),
  dimensions: z.number().int().min(128).max(3072).default(768),
  batchSize: z.number().int().positive().max(100).default(100),
  concurrency: z.coerce
    .number()
    .int()
    .positive()
    .max(16)
    .default(Number.parseInt(process.env.NEXO_EMBEDDING_CONCURRENCY ?? "4", 10) || 4),
  maxRetries: z.number().int().nonnegative().max(10).default(3),
  retryDelayMs: z.number().int().positive().max(60_000).default(1000),
});

export const defaultEmbeddingConfig: EmbeddingConfig = {
  model: "gemini-embedding-001",
  dimensions: 768,
  batchSize: 100,
  concurrency: Number.parseInt(process.env.NEXO_EMBEDDING_CONCURRENCY ?? "4", 10) || 4,
  maxRetries: 3,
  retryDelayMs: 1000,
};

export function resolveEmbeddingConfig(
  overrides: Partial<EmbeddingConfig> = {},
): EmbeddingConfig {
  return embeddingConfigSchema.parse({ ...defaultEmbeddingConfig, ...overrides });
}
