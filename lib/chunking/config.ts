import { z } from "zod";
import type { ChunkingConfig } from "@/lib/chunking/types";

export const chunkingConfigSchema = z
  .object({
    chunkSize: z.number().int().positive().max(20_000),
    chunkOverlap: z.number().int().nonnegative(),
    minChunkSize: z.number().int().positive(),
    maxChunkSize: z.number().int().positive().max(20_000),
    maxChunks: z.number().int().positive().max(100_000),
    separators: z.array(z.string().min(1)).min(1),
    lengthUnit: z.literal("characters"),
  })
  .refine((config) => config.chunkSize <= config.maxChunkSize, {
    message: "chunkSize must not exceed maxChunkSize",
    path: ["chunkSize"],
  })
  .refine((config) => config.chunkOverlap < config.chunkSize, {
    message: "chunkOverlap must be smaller than chunkSize",
    path: ["chunkOverlap"],
  })
  .refine((config) => config.minChunkSize <= config.chunkSize, {
    message: "minChunkSize must not exceed chunkSize",
    path: ["minChunkSize"],
  });

export const defaultChunkingConfig: ChunkingConfig = {
  chunkSize: 1000,
  chunkOverlap: 150,
  minChunkSize: 100,
  maxChunkSize: 2000,
  maxChunks: 5000,
  separators: ["\n\n", "\n", ". ", "! ", "? ", " "],
  lengthUnit: "characters",
};

export function resolveChunkingConfig(
  overrides: Partial<ChunkingConfig> = {},
): ChunkingConfig {
  return chunkingConfigSchema.parse({ ...defaultChunkingConfig, ...overrides });
}
