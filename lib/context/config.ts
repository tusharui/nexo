import { z } from "zod";
import type { ContextConfig } from "@/lib/context/types";

export const contextConfigSchema = z
  .object({
    enabled: z.boolean(),
    maxPromptTokens: z.number().int().positive().max(1_000_000),
    maxEvidenceTokens: z.number().int().positive().max(500_000),
    maxHistoryTokens: z.number().int().nonnegative().max(200_000),
    maxOutputTokens: z.number().int().positive().max(8192),
    maxEvidenceChunks: z.number().int().positive().max(100),
    maxHistoryMessages: z.number().int().nonnegative().max(50),
    maxContextCharacters: z.number().int().positive().max(200_000),
    charsPerToken: z.number().min(2).max(8),
  })
  .refine(
    (config) =>
      config.maxEvidenceTokens + config.maxHistoryTokens + config.maxOutputTokens <=
      config.maxPromptTokens,
    {
      message: "token budgets exceed maxPromptTokens",
      path: ["maxPromptTokens"],
    },
  );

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

export const defaultContextConfig: ContextConfig = {
  enabled: envBool("NEXO_CONTEXT_MANAGEMENT_ENABLED", true),
  maxPromptTokens: envInt("NEXO_CONTEXT_MAX_PROMPT_TOKENS", 32_000, 1024, 1_000_000),
  maxEvidenceTokens: envInt("NEXO_CONTEXT_MAX_EVIDENCE_TOKENS", 16_000, 256, 500_000),
  maxHistoryTokens: envInt("NEXO_CONTEXT_MAX_HISTORY_TOKENS", 4000, 0, 200_000),
  maxOutputTokens: envInt("NEXO_CONTEXT_MAX_OUTPUT_TOKENS", 1024, 1, 8192),
  maxEvidenceChunks: envInt("NEXO_CONTEXT_MAX_EVIDENCE_CHUNKS", 12, 1, 100),
  maxHistoryMessages: envInt("NEXO_CONTEXT_MAX_HISTORY_MESSAGES", 6, 0, 50),
  maxContextCharacters: envInt("NEXO_CONTEXT_MAX_CHARACTERS", 12_000, 100, 200_000),
  charsPerToken: envNumber("NEXO_CONTEXT_CHARS_PER_TOKEN", 4, 2, 8),
};

export function resolveContextConfig(overrides: Partial<ContextConfig> = {}): ContextConfig {
  return contextConfigSchema.parse({ ...defaultContextConfig, ...overrides });
}
