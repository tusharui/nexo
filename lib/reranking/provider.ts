import { createCohereRerankProvider } from "@/lib/reranking/cohere";
import { RerankError } from "@/lib/reranking/errors";
import type {
  CreateRerankProviderOptions,
  RerankConfig,
  RerankProvider,
} from "@/lib/reranking/types";

export function createRerankProvider(
  name: RerankConfig["provider"],
  options: CreateRerankProviderOptions = {},
): RerankProvider {
  if (name === "cohere") {
    return createCohereRerankProvider(options);
  }
  throw new RerankError("CONFIGURATION_ERROR", "Unsupported rerank provider", false);
}
