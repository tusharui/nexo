import { z } from "zod";
import type { MMRConfig } from "@/lib/mmr/types";

export const mmrConfigSchema = z
  .object({
    enabled: z.boolean(),
    lambda: z.number().min(0).max(1),
    candidateTopK: z.number().int().positive().max(100),
    finalTopK: z.number().int().positive().max(20),
  })
  .refine((config) => config.finalTopK <= config.candidateTopK, {
    message: "finalTopK must not exceed candidateTopK",
    path: ["finalTopK"],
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

export const defaultMMRConfig: MMRConfig = {
  enabled: envBool("NEXO_MMR_ENABLED", false),
  lambda: envNumber("NEXO_MMR_LAMBDA", 0.7, 0, 1),
  candidateTopK: envInt("NEXO_MMR_CANDIDATE_TOP_K", 20, 1, 100),
  finalTopK: envInt("NEXO_MMR_FINAL_TOP_K", 5, 1, 20),
};

export function resolveMMRConfig(overrides: Partial<MMRConfig> = {}): MMRConfig {
  return mmrConfigSchema.parse({ ...defaultMMRConfig, ...overrides });
}
