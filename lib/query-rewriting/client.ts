import { createGeminiGenerationClient } from "@/lib/generation/client";
import { QueryRewriteError } from "@/lib/query-rewriting/errors";
import type { QueryRewriteClient } from "@/lib/query-rewriting/types";

export function createGeminiQueryRewriteClient(
  apiKey = process.env.GEMINI_API_KEY,
): QueryRewriteClient {
  if (!apiKey) {
    throw new QueryRewriteError(
      "CONFIGURATION_ERROR",
      "GEMINI_API_KEY is not configured",
      false,
    );
  }

  const client = createGeminiGenerationClient(apiKey);

  return {
    async generate(params) {
      try {
        return await client.generate(params);
      } catch (error) {
        const code = (error as { code?: unknown }).code;
        if (code === "TIMEOUT") {
          throw new QueryRewriteError("TIMEOUT", "Query rewriting timed out", true);
        }
        if (code === "RATE_LIMITED") {
          throw new QueryRewriteError("RATE_LIMITED", "Query rewriting was rate limited", true);
        }
        if (code === "EMPTY_RESPONSE") {
          throw new QueryRewriteError("EMPTY_RESPONSE", "Query rewriting returned no output", true);
        }
        if (code === "CONFIGURATION_ERROR") {
          throw new QueryRewriteError(
            "CONFIGURATION_ERROR",
            "Query rewriting is not configured",
            false,
          );
        }
        throw new QueryRewriteError("GEMINI_ERROR", "Query rewriting failed", true);
      }
    },
  };
}
