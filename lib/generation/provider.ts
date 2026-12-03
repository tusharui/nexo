import { createGeminiGenerationClient, type GeminiGenerationClient } from "@/lib/generation/client";
import { GenerationError } from "@/lib/generation/errors";
import type { GenerationConfig } from "@/lib/generation/types";

export type GenerationProviderName = "gemini";

export type GenerationProvider = GeminiGenerationClient;

export function createGenerationProvider(
  name: string,
  config: Partial<GenerationConfig> = {},
): GenerationProvider {
  if (name === "gemini") {
    return createGeminiGenerationClient(undefined, config);
  }
  throw new GenerationError(
    "CONFIGURATION_ERROR",
    `Unsupported generation provider: ${name}`,
    false,
  );
}
