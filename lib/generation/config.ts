import { z } from "zod";
import type { GenerationConfig } from "@/lib/generation/types";

export const generationConfigSchema = z.object({
  provider: z
    .enum(["gemini", "groq", "auto"])
    .default(
      (process.env.NEXO_GENERATION_PROVIDER as "gemini" | "groq" | "auto" | undefined) ?? "auto",
    ),
  model: z.string().min(1).default(process.env.GEMINI_GENERATION_MODEL ?? "gemini-2.5-flash"),
  temperature: z.number().min(0).max(2).default(0),
  maxOutputTokens: z.number().int().positive().max(8192).default(1024),
  maxContextCharacters: z.number().int().positive().max(100_000).default(12000),
  requestTimeoutMs: z.number().int().positive().max(120_000).default(30000),
  maxRetries: z.number().int().nonnegative().max(5).default(2),
  retryDelayMs: z.number().int().positive().max(30_000).default(1000),
});

export const defaultGenerationConfig: GenerationConfig = {
  provider:
    (process.env.NEXO_GENERATION_PROVIDER as "gemini" | "groq" | "auto" | undefined) ?? "auto",
  model: process.env.GEMINI_GENERATION_MODEL ?? "gemini-2.5-flash",
  temperature: 0,
  maxOutputTokens: 1024,
  maxContextCharacters: 12000,
  requestTimeoutMs: 30000,
  maxRetries: 2,
  retryDelayMs: 1000,
};

export function resolveGenerationConfig(
  overrides: Partial<GenerationConfig> = {},
): GenerationConfig {
  return generationConfigSchema.parse({ ...defaultGenerationConfig, ...overrides });
}
