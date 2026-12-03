import { z } from "zod";
import type { GroundingConfig } from "@/lib/grounding/types";

export const groundingConfigSchema = z.object({
  enabled: z.boolean(),
  requireCitations: z.boolean(),
  maxConflicts: z.number().int().nonnegative().max(20),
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

export const defaultGroundingConfig: GroundingConfig = {
  enabled: envBool("NEXO_GROUNDING_ENABLED", true),
  requireCitations: envBool("NEXO_GROUNDING_REQUIRE_CITATIONS", true),
  maxConflicts: envInt("NEXO_GROUNDING_MAX_CONFLICTS", 5, 0, 20),
};

export function resolveGroundingConfig(
  overrides: Partial<GroundingConfig> = {},
): GroundingConfig {
  return groundingConfigSchema.parse({ ...defaultGroundingConfig, ...overrides });
}
