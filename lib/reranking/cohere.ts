import { z } from "zod";
import { RerankError } from "@/lib/reranking/errors";
import type {
  CreateRerankProviderOptions,
  RerankProvider,
  RerankProviderRequest,
} from "@/lib/reranking/types";

const cohereRerankResponseSchema = z.object({
  results: z.array(
    z.object({
      index: z.number().int().nonnegative(),
      relevance_score: z.number(),
    }),
  ),
  meta: z
    .object({
      billed_units: z
        .object({
          input_tokens: z.number().nonnegative().nullish(),
          output_tokens: z.number().nonnegative().nullish(),
          search_units: z.number().nonnegative().nullish(),
        })
        .nullish(),
    })
    .nullish(),
});

function mapStatus(status: number): RerankError {
  if (status === 401 || status === 403 || status === 498) {
    return new RerankError("AUTH_FAILED", "Rerank provider authentication failed", false);
  }
  if (status === 429) {
    return new RerankError("RATE_LIMITED", "Rerank provider rate limit exceeded", true);
  }
  if (status === 408 || status === 504) {
    return new RerankError("TIMEOUT", "Rerank provider timed out", true);
  }
  if (status === 499) {
    return new RerankError("ABORTED", "Rerank request was cancelled", false);
  }
  if (status === 400 || status === 404 || status === 422) {
    return new RerankError("INVALID_REQUEST", "Rerank provider rejected the request", false);
  }
  if (status >= 500) {
    return new RerankError("PROVIDER_UNAVAILABLE", "Rerank provider is unavailable", true);
  }
  return new RerankError("PROVIDER_UNAVAILABLE", "Rerank provider request failed", true);
}

export function createCohereRerankProvider(
  options: CreateRerankProviderOptions = {},
): RerankProvider {
  const apiKey = options.apiKey ?? process.env.COHERE_API_KEY;
  const fetchImpl = options.fetchImpl ?? fetch;

  if (!apiKey) {
    throw new RerankError("CONFIGURATION_ERROR", "COHERE_API_KEY is not configured", false);
  }

  return {
    name: "cohere",
    async rerank(request: RerankProviderRequest) {
      if (request.signal?.aborted) {
        throw new RerankError("ABORTED", "Rerank request was cancelled", false);
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), request.timeoutMs);
      const signal = request.signal
        ? AbortSignal.any([controller.signal, request.signal])
        : controller.signal;

      try {
        const response = await fetchImpl(`${request.baseUrl.replace(/\/$/, "")}/v2/rerank`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
            "X-Client-Name": "nexo",
          },
          body: JSON.stringify({
            model: request.model,
            query: request.query,
            documents: request.documents,
            top_n: request.topN,
            max_tokens_per_doc: request.maxTokensPerDocument,
          }),
          signal,
        });

        if (!response.ok) {
          throw mapStatus(response.status);
        }

        let parsed: z.infer<typeof cohereRerankResponseSchema>;
        try {
          parsed = cohereRerankResponseSchema.parse(await response.json());
        } catch {
          throw new RerankError("INVALID_RESPONSE", "Rerank provider returned invalid output", false);
        }

        const inputTokens = parsed.meta?.billed_units?.input_tokens;
        const outputTokens = parsed.meta?.billed_units?.output_tokens;
        const searchUnits = parsed.meta?.billed_units?.search_units;

        return {
          results: parsed.results.map((result) => ({
            index: result.index,
            relevanceScore: result.relevance_score,
          })),
          ...(inputTokens !== undefined ||
          outputTokens !== undefined ||
          searchUnits !== undefined
            ? {
                usage: {
                  ...(inputTokens != null ? { inputTokens } : {}),
                  ...(outputTokens != null ? { outputTokens } : {}),
                  ...(searchUnits != null ? { searchUnits } : {}),
                },
              }
            : {}),
        };
      } catch (error) {
        if (error instanceof RerankError) throw error;
        if (error instanceof Error && error.name === "AbortError") {
          if (request.signal?.aborted) {
            throw new RerankError("ABORTED", "Rerank request was cancelled", false);
          }
          throw new RerankError("TIMEOUT", "Rerank provider timed out", true);
        }
        throw new RerankError("PROVIDER_UNAVAILABLE", "Rerank provider request failed", true);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
