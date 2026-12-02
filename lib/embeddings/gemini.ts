import { GoogleGenAI } from "@google/genai";
import { resolveEmbeddingConfig } from "@/lib/embeddings/config";
import { EmbeddingError } from "@/lib/embeddings/errors";
import type {
  EmbeddingConfig,
  EmbeddingResult,
  EmbeddingTaskType,
} from "@/lib/embeddings/types";

export function createGeminiEmbeddingClient(apiKey = process.env.GEMINI_API_KEY) {
  if (!apiKey) {
    throw new EmbeddingError(
      "CONFIGURATION_ERROR",
      "GEMINI_API_KEY is not configured",
      false,
    );
  }
  return new GoogleGenAI({ apiKey });
}

function getStatusCode(error: unknown): number | undefined {
  const candidate = error as {
    status?: unknown;
    code?: unknown;
    response?: { status?: unknown };
  };
  if (typeof candidate?.status === "number") return candidate.status;
  if (typeof candidate?.response?.status === "number") return candidate.response.status;
  if (typeof candidate?.code === "number") return candidate.code;
  return undefined;
}

function isRetryable(error: unknown): boolean {
  const status = getStatusCode(error);
  if (status !== undefined) {
    return [408, 429, 500, 502, 503, 504].includes(status);
  }
  const message =
    error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return /rate limit|429|timeout|timed out|unavailable|internal server|fetch failed|network/.test(
    message,
  );
}

function safeErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message.slice(0, 300);
  return "Unknown embedding error";
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function runWithRetry<T>(
  operation: () => Promise<T>,
  maxRetries: number,
  retryDelayMs: number,
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await operation();
    } catch (error) {
      if (!isRetryable(error) || attempt >= maxRetries) throw error;
      attempt += 1;
      const baseDelay = retryDelayMs * 2 ** (attempt - 1);
      const jitter = 0.75 + Math.random() * 0.5;
      const delay = Math.min(baseDelay * jitter, 30_000);
      await sleep(delay);
    }
  }
}

function normalizeVector(vector: number[]): number[] {
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  if (!Number.isFinite(norm) || norm === 0) {
    throw new EmbeddingError(
      "INVALID_VECTOR",
      "Embedding vector is not finite or has zero magnitude",
      false,
    );
  }
  return vector.map((value) => value / norm);
}

function validateVector(vector: number[], dimensions: number, index: number): void {
  if (!Array.isArray(vector) || vector.length !== dimensions) {
    throw new EmbeddingError(
      "DIMENSION_MISMATCH",
      `Embedding ${index} has ${vector?.length ?? 0} dimensions, expected ${dimensions}`,
      false,
    );
  }
  if (!vector.every((value) => Number.isFinite(value))) {
    throw new EmbeddingError(
      "INVALID_VECTOR",
      `Embedding ${index} contains a non-finite value`,
      false,
    );
  }
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

export interface GeminiEmbedContentParams {
  model: string;
  contents: string[];
  config: {
    taskType: EmbeddingTaskType;
    outputDimensionality: number;
  };
}

export async function embedTexts(params: {
  texts: string[];
  taskType: EmbeddingTaskType;
  config?: Partial<EmbeddingConfig>;
  embedContent: (params: GeminiEmbedContentParams) => Promise<{
    embeddings?: Array<{ values?: number[] }>;
  }>;
}): Promise<EmbeddingResult[]> {
  const config = resolveEmbeddingConfig(params.config ?? {});

  if (params.texts.length === 0) {
    throw new EmbeddingError("EMPTY_INPUT", "No texts were provided for embedding", false);
  }
  if (params.texts.some((text) => text.length === 0)) {
    throw new EmbeddingError("EMPTY_TEXT", "Embedding input contains an empty string", false);
  }

  const batches = chunkArray(params.texts, config.batchSize);
  const results: EmbeddingResult[] = [];

  for (let batchIndex = 0; batchIndex < batches.length; batchIndex += 1) {
    const batch = batches[batchIndex];
    if (!batch) continue;
    const offset = batchIndex * config.batchSize;

    try {
      const response = await runWithRetry(
        async () =>
          params.embedContent({
            model: config.model,
            contents: batch,
            config: {
              taskType: params.taskType,
              outputDimensionality: config.dimensions,
            },
          }),
        config.maxRetries,
        config.retryDelayMs,
      );

      const embeddings = response.embeddings ?? [];
      if (embeddings.length !== batch.length) {
        throw new EmbeddingError(
          "BATCH_FAILED",
          `Gemini returned ${embeddings.length} embeddings for ${batch.length} inputs`,
          true,
        );
      }

      for (let index = 0; index < batch.length; index += 1) {
        const embedding = embeddings[index];
        const vector = embedding?.values;
        if (!vector) {
          throw new EmbeddingError(
            "BATCH_FAILED",
            `Gemini returned no vector for input ${offset + index}`,
            true,
          );
        }
        validateVector(vector, config.dimensions, offset + index);
        results.push({
          index: offset + index,
          vector: normalizeVector(vector),
          status: "SUCCESS",
        });
      }
    } catch (error) {
      const message = safeErrorMessage(error);
      for (let index = 0; index < batch.length; index += 1) {
        results.push({
          index: offset + index,
          vector: [],
          status: "FAILED",
          error: message,
        });
      }
    }
  }

  return results.sort((a, b) => a.index - b.index);
}

export async function embedQuery(
  text: string,
  params: {
    config?: Partial<EmbeddingConfig>;
    embedContent?: (request: GeminiEmbedContentParams) => Promise<{
      embeddings?: Array<{ values?: number[] }>;
    }>;
  } = {},
): Promise<EmbeddingResult> {
  const results = await embedTexts({
    texts: [text],
    taskType: "RETRIEVAL_QUERY",
    config: params.config,
    embedContent:
      params.embedContent ??
      ((request) => createGeminiEmbeddingClient().models.embedContent(request)),
  });
  const result = results[0];
  if (!result) {
    throw new EmbeddingError("INTERNAL_ERROR", "Query embedding was not returned", false);
  }
  return result;
}
