import { createGeminiGenerationClient, type GenerationRequestParams } from "@/lib/generation/client";
import { createGroqGenerationClient } from "@/lib/generation/groq";
import { GenerationError } from "@/lib/generation/errors";
import { logStructured } from "@/lib/observability/log";
import type { GenerationConfig, TokenUsage } from "@/lib/generation/types";

export type GenerationProviderName = "gemini" | "groq" | "auto";

export interface GenerationClient {
  readonly usage?: TokenUsage;
  generate(params: GenerationRequestParams): Promise<string>;
  stream(
    params: GenerationRequestParams & { onToken: (text: string) => void },
  ): Promise<string>;
}

export type GenerationProvider = GenerationClient;

function fallbackClient(clients: GenerationClient[]): GenerationClient {
  let active: GenerationClient | undefined;

  function report(index: number, error: unknown): void {
    logStructured("generation.provider_fallback", {
      stage: `provider_${index}`,
      reason: error instanceof Error ? error.message.slice(0, 200) : "unknown",
    });
  }

  return {
    get usage() {
      return active?.usage;
    },
    async generate(params) {
      let lastError: unknown;
      for (let index = 0; index < clients.length; index += 1) {
        const client = clients[index]!;
        try {
          const result = await client.generate(params);
          active = client;
          return result;
        } catch (error) {
          lastError = error;
          report(index, error);
        }
      }
      throw lastError ?? new GenerationError("INTERNAL_ERROR", "No generation provider available", true);
    },
    async stream(params) {
      let lastError: unknown;
      for (let index = 0; index < clients.length; index += 1) {
        const client = clients[index]!;
        let emitted = false;
        try {
          const result = await client.stream({
            ...params,
            onToken: (text) => {
              emitted = true;
              params.onToken(text);
            },
          });
          active = client;
          return result;
        } catch (error) {
          lastError = error;
          report(index, error);
          // Tokens already sent to the client cannot be retracted.
          if (emitted) throw error;
        }
      }
      throw lastError ?? new GenerationError("INTERNAL_ERROR", "No generation provider available", true);
    },
  };
}

export function createGenerationProvider(
  name: string,
  config: Partial<GenerationConfig> = {},
): GenerationProvider {
  if (name === "gemini") {
    return createGeminiGenerationClient(undefined, config);
  }
  if (name === "groq") {
    return createGroqGenerationClient();
  }

  const clients: GenerationClient[] = [];
  if (process.env.GEMINI_API_KEY?.trim()) {
    clients.push(createGeminiGenerationClient(undefined, config));
  }
  if (process.env.GROQ_API_KEY?.trim()) {
    clients.push(createGroqGenerationClient());
  }
  if (clients.length === 0) {
    return createGeminiGenerationClient(undefined, config);
  }
  if (clients.length === 1) return clients[0]!;
  return fallbackClient(clients);
}
