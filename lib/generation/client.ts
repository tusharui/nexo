import { GoogleGenAI } from "@google/genai";
import { resolveGenerationConfig } from "@/lib/generation/config";
import { GenerationError } from "@/lib/generation/errors";
import type { GenerationConfig, TokenUsage } from "@/lib/generation/types";
import { withExponentialBackoff } from "@/lib/ingestion/retry";

export interface GenerationRequestParams {
  model: string;
  systemInstruction: string;
  userPrompt: string;
  temperature: number;
  maxOutputTokens: number;
  requestTimeoutMs: number;
  responseJsonSchema?: unknown;
  abortSignal?: AbortSignal;
  maxRetries?: number;
  retryDelayMs?: number;
}

export interface GeminiGenerationClient {
  readonly usage?: TokenUsage;
  generate(params: GenerationRequestParams): Promise<string>;
  stream(params: GenerationRequestParams & { onToken: (text: string) => void }): Promise<string>;
}

export function mapProviderError(error: unknown): GenerationError {
  if (error instanceof GenerationError) return error;
  const candidate = error as { name?: unknown; status?: unknown; code?: unknown } | null;
  if (candidate?.name === "AbortError") {
    return new GenerationError("TIMEOUT", "Gemini request timed out", true);
  }
  const status = candidate?.status;
  const codeStatus = candidate?.code;
  if (status === 429 || codeStatus === 429) {
    return new GenerationError("RATE_LIMITED", "Gemini rate limit exceeded", true);
  }
  if (status === 408 || status === 504 || codeStatus === 504) {
    return new GenerationError("TIMEOUT", "Gemini request timed out", true);
  }
  if (typeof status === "number" && status >= 500) {
    return new GenerationError("GEMINI_ERROR", "Gemini service unavailable", true);
  }
  if (typeof status === "number" && status >= 400) {
    return new GenerationError("INVALID_REQUEST", "Gemini rejected the request", false);
  }
  return new GenerationError("GEMINI_ERROR", "Gemini generation failed", true);
}

export function readUsage(response: {
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
}): TokenUsage | undefined {
  const prompt = response.usageMetadata?.promptTokenCount;
  const completion = response.usageMetadata?.candidatesTokenCount;
  if (typeof prompt !== "number" && typeof completion !== "number") return undefined;
  return {
    promptTokens: typeof prompt === "number" ? prompt : 0,
    completionTokens: typeof completion === "number" ? completion : 0,
    totalTokens:
      typeof response.usageMetadata?.totalTokenCount === "number"
        ? response.usageMetadata.totalTokenCount
        : (typeof prompt === "number" ? prompt : 0) +
          (typeof completion === "number" ? completion : 0),
  };
}

export function createGeminiGenerationClient(
  apiKey = process.env.GEMINI_API_KEY,
  configOverrides: Partial<GenerationConfig> = {},
): GeminiGenerationClient {
  if (!apiKey) {
    throw new GenerationError("CONFIGURATION_ERROR", "GEMINI_API_KEY is not configured", false);
  }
  const client = new GoogleGenAI({ apiKey });
  const config = resolveGenerationConfig(configOverrides);
  let usage: TokenUsage | undefined;

  function retryOptions(params: GenerationRequestParams, retryable: () => boolean) {
    return {
      maxAttempts: Math.max(1, (params.maxRetries ?? config.maxRetries) + 1),
      baseDelayMs: params.retryDelayMs ?? config.retryDelayMs,
      maxDelayMs: Math.max(params.retryDelayMs ?? config.retryDelayMs, 30_000),
      retryIf: (error: unknown) =>
        retryable() && error instanceof GenerationError && error.retryable,
    };
  }

  return {
    get usage() {
      return usage;
    },
    async generate(params) {
      let retryable = true;
      return withExponentialBackoff(async () => {
        retryable = true;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), params.requestTimeoutMs);
        const signal = params.abortSignal
          ? AbortSignal.any([controller.signal, params.abortSignal])
          : controller.signal;
        try {
          const response = await client.models.generateContent({
            model: params.model,
            contents: params.userPrompt,
            config: {
              systemInstruction: params.systemInstruction,
              responseMimeType: "application/json",
              ...(params.responseJsonSchema !== undefined
                ? { responseJsonSchema: params.responseJsonSchema }
                : {}),
              temperature: params.temperature,
              maxOutputTokens: params.maxOutputTokens,
              abortSignal: signal,
            },
          });
          const text = response.text?.trim();
          if (!text) {
            throw new GenerationError("EMPTY_RESPONSE", "Gemini returned an empty response", true);
          }
          usage = readUsage(response) ?? usage;
          return text;
        } catch (error) {
          if (params.abortSignal?.aborted) retryable = false;
          const mapped = mapProviderError(error);
          if (mapped.code === "EMPTY_RESPONSE") retryable = false;
          throw mapped;
        } finally {
          clearTimeout(timer);
        }
      }, retryOptions(params, () => retryable));
    },
    async stream(params) {
      let retryable = true;
      let emitted = false;
      return withExponentialBackoff(async () => {
        retryable = true;
        emitted = false;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), params.requestTimeoutMs);
        const signal = params.abortSignal
          ? AbortSignal.any([controller.signal, params.abortSignal])
          : controller.signal;
        let raw = "";
        try {
          const stream = await client.models.generateContentStream({
            model: params.model,
            contents: params.userPrompt,
            config: {
              systemInstruction: params.systemInstruction,
              responseMimeType: "application/json",
              ...(params.responseJsonSchema !== undefined
                ? { responseJsonSchema: params.responseJsonSchema }
                : {}),
              temperature: params.temperature,
              maxOutputTokens: params.maxOutputTokens,
              abortSignal: signal,
            },
          });
          for await (const chunk of stream) {
            const chunkUsage = readUsage(chunk as { usageMetadata?: {
              promptTokenCount?: number;
              candidatesTokenCount?: number;
              totalTokenCount?: number;
            } });
            if (chunkUsage) usage = chunkUsage;
            const text = chunk.text?.trim() ? chunk.text : "";
            if (text) {
              emitted = true;
              raw += text;
              params.onToken(text);
            }
          }
          if (!raw.trim()) {
            throw new GenerationError("EMPTY_RESPONSE", "Gemini returned an empty response", true);
          }
          return raw;
        } catch (error) {
          if (params.abortSignal?.aborted || emitted) retryable = false;
          const mapped = mapProviderError(error);
          if (mapped.code === "EMPTY_RESPONSE") retryable = false;
          throw mapped;
        } finally {
          clearTimeout(timer);
        }
      }, retryOptions(params, () => retryable && !emitted));
    },
  } satisfies GeminiGenerationClient;
}
