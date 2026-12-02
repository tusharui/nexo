import { GoogleGenAI } from "@google/genai";
import { resolveGenerationConfig } from "@/lib/generation/config";
import { GenerationError } from "@/lib/generation/errors";
import type { GenerationConfig } from "@/lib/generation/types";

export interface GeminiGenerationClient {
  generate(params: {
    model: string;
    systemInstruction: string;
    userPrompt: string;
    temperature: number;
    maxOutputTokens: number;
    requestTimeoutMs: number;
  }): Promise<string>;
}

export function createGeminiGenerationClient(apiKey = process.env.GEMINI_API_KEY) {
  if (!apiKey) {
    throw new GenerationError("CONFIGURATION_ERROR", "GEMINI_API_KEY is not configured", false);
  }
  const client = new GoogleGenAI({ apiKey });

  return {
    async generate(params) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), params.requestTimeoutMs);
      try {
        const response = await client.models.generateContent({
          model: params.model,
          contents: params.userPrompt,
          config: {
            systemInstruction: params.systemInstruction,
            responseMimeType: "application/json",
            temperature: params.temperature,
            maxOutputTokens: params.maxOutputTokens,
            abortSignal: controller.signal,
          },
        });
        const text = response.text?.trim();
        if (!text) {
          throw new GenerationError("EMPTY_RESPONSE", "Gemini returned an empty response", true);
        }
        return text;
      } catch (error) {
        if (error instanceof GenerationError) throw error;
        if (error instanceof Error && error.name === "AbortError") {
          throw new GenerationError("TIMEOUT", "Gemini request timed out", true);
        }
        const status = (error as { status?: unknown }).status;
        if (status === 429) {
          throw new GenerationError("RATE_LIMITED", "Gemini rate limit exceeded", true);
        }
        throw new GenerationError("GEMINI_ERROR", "Gemini generation failed", true);
      } finally {
        clearTimeout(timer);
      }
    },
  } satisfies GeminiGenerationClient;
}

export function resolveGenerationConfigWithOverrides(
  overrides: Partial<GenerationConfig> = {},
): GenerationConfig {
  return resolveGenerationConfig(overrides);
}
