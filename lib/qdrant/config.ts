import { z } from "zod";
import { resolveEmbeddingConfig } from "@/lib/embeddings/config";
import { QdrantError } from "@/lib/qdrant/errors";
import type { QdrantConfig } from "@/lib/qdrant/types";

export const qdrantConfigSchema = z.object({
  url: z.string().url(),
  apiKey: z.string().min(1),
  collectionName: z.string().min(1).max(100).default("recallix_chunks"),
  vectorSize: z.number().int().positive(),
  batchSize: z.number().int().positive().max(1000).default(100),
  maxRetries: z.number().int().nonnegative().max(10).default(3),
  retryDelayMs: z.number().int().positive().max(60_000).default(1000),
  timeoutMs: z.number().int().positive().max(300_000).default(30_000),
});

export function resolveQdrantConfig(overrides: Partial<QdrantConfig> = {}): QdrantConfig {
  const embeddingConfig = resolveEmbeddingConfig();
  const url = process.env.QDRANT_URL ?? process.env.QDRANT_END_POINT;
  const apiKey = process.env.QDRANT_API_KEY;

  if (!url || !apiKey) {
    throw new QdrantError("CONFIGURATION_ERROR", "Qdrant is not configured", false);
  }

  return qdrantConfigSchema.parse({
    url,
    apiKey,
    collectionName: process.env.QDRANT_COLLECTION_NAME ?? "recallix_chunks",
    vectorSize: embeddingConfig.dimensions,
    batchSize: 100,
    maxRetries: 3,
    retryDelayMs: 1000,
    timeoutMs: 30_000,
    ...overrides,
  });
}
