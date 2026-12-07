import { GenerationError } from "@/lib/generation/errors";
import type { GenerationRequestParams } from "@/lib/generation/client";
import type { TokenUsage } from "@/lib/generation/types";

export const DEFAULT_GROQ_MODEL = "qwen/qwen3.8-27b";

export function resolveGroqConfig(): { apiKey: string; model: string; baseUrl: string } {
  const apiKey = process.env.GROQ_API_KEY?.trim();
  return {
    apiKey: apiKey ?? "",
    model: process.env.GROQ_MODEL?.trim() || DEFAULT_GROQ_MODEL,
    baseUrl: (process.env.GROQ_BASE_URL?.trim() || "https://api.groq.com/openai/v1").replace(/\/$/, ""),
  };
}

function toGenerationError(status: number, message: string): GenerationError {
  if (status === 429) return new GenerationError("RATE_LIMITED", message, true);
  if (status === 401 || status === 403) {
    return new GenerationError("INVALID_REQUEST", message, false);
  }
  if (status >= 500) return new GenerationError("GROQ_ERROR", message, true);
  if (status >= 400) return new GenerationError("INVALID_REQUEST", message, false);
  return new GenerationError("GROQ_ERROR", message, true);
}

function readUsage(value: unknown): TokenUsage | undefined {
  if (!value || typeof value !== "object") return undefined;
  const usage = value as {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
  if (
    typeof usage.prompt_tokens !== "number" &&
    typeof usage.completion_tokens !== "number" &&
    typeof usage.total_tokens !== "number"
  ) {
    return undefined;
  }
  const promptTokens = usage.prompt_tokens ?? 0;
  const completionTokens = usage.completion_tokens ?? 0;
  return {
    promptTokens,
    completionTokens,
    totalTokens: usage.total_tokens ?? promptTokens + completionTokens,
  };
}

function requestSignal(params: GenerationRequestParams): AbortSignal {
  const timeout = AbortSignal.timeout(params.requestTimeoutMs);
  return params.abortSignal ? AbortSignal.any([params.abortSignal, timeout]) : timeout;
}

export interface GroqGenerationClient {
  readonly usage?: TokenUsage;
  generate(params: GenerationRequestParams): Promise<string>;
  stream(params: GenerationRequestParams & { onToken: (text: string) => void }): Promise<string>;
}

export function createGroqGenerationClient(
  apiKey = resolveGroqConfig().apiKey,
): GroqGenerationClient {
  const config = resolveGroqConfig();
  const token = apiKey || config.apiKey;
  let usage: TokenUsage | undefined;

  function body(params: GenerationRequestParams, stream: boolean) {
    return JSON.stringify({
      model: config.model,
      messages: [
        { role: "system", content: params.systemInstruction },
        { role: "user", content: params.userPrompt },
      ],
      temperature: params.temperature,
      max_tokens: params.maxOutputTokens,
      response_format: { type: "json_object" },
      ...(stream ? { stream: true } : {}),
    });
  }

  async function request(params: GenerationRequestParams, stream: boolean) {
    if (!token) {
      throw new GenerationError("CONFIGURATION_ERROR", "GROQ_API_KEY is not configured", false);
    }
    const response = await fetch(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: body(params, stream),
      signal: requestSignal(params),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw toGenerationError(
        response.status,
        `Groq request failed (${response.status}): ${detail.slice(0, 300)}`,
      );
    }
    return response;
  }

  function contentOf(data: unknown): string {
    if (!data || typeof data !== "object") return "";
    const choice = (data as { choices?: Array<{ message?: { content?: unknown }; delta?: { content?: unknown } }> })
      .choices?.[0];
    const value = choice?.message?.content ?? choice?.delta?.content;
    return typeof value === "string" ? value : "";
  }

  return {
    get usage() {
      return usage;
    },
    async generate(params) {
      const response = await request(params, false);
      const data = (await response.json()) as unknown;
      usage = readUsage((data as { usage?: unknown })?.usage) ?? usage;
      const content = contentOf(data);
      if (!content) throw new GenerationError("GROQ_ERROR", "Groq returned an empty response", true);
      return content;
    },
    async stream(params) {
      const response = await request(params, true);
      if (!response.body) {
        throw new GenerationError("GROQ_ERROR", "Groq streaming is not supported", true);
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let full = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let boundary = buffer.indexOf("\n\n");
        while (boundary !== -1) {
          const block = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          boundary = buffer.indexOf("\n\n");
          const line = block
            .split("\n")
            .find((entry) => entry.startsWith("data:"));
          if (!line) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === "[DONE]") continue;
          try {
            const data = JSON.parse(payload) as unknown;
            usage = readUsage((data as { usage?: unknown })?.usage) ?? usage;
            const delta = contentOf(data);
            if (delta) {
              full += delta;
              params.onToken(delta);
            }
          } catch {
            throw new GenerationError("GROQ_ERROR", "Invalid Groq stream event", true);
          }
        }
      }

      if (!full) throw new GenerationError("GROQ_ERROR", "Groq returned an empty response", true);
      return full;
    },
  };
}
