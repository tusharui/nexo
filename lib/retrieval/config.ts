import { z } from "zod";
import type { RetrievalConfig } from "@/lib/retrieval/types";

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
