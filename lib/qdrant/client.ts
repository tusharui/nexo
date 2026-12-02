import { QdrantClient } from "@qdrant/js-client-rest";
import { resolveQdrantConfig } from "@/lib/qdrant/config";
import type { QdrantConfig } from "@/lib/qdrant/types";

const globalForQdrant = globalThis as typeof globalThis & {
  qdrantClient?: QdrantClient;
  qdrantConfig?: QdrantConfig;
};

export function getQdrantConfig(): QdrantConfig {
  if (!globalForQdrant.qdrantConfig) {
    globalForQdrant.qdrantConfig = resolveQdrantConfig();
  }
  return globalForQdrant.qdrantConfig;
}

export function getQdrantClient(): QdrantClient {
  if (!globalForQdrant.qdrantClient) {
    const config = getQdrantConfig();
    globalForQdrant.qdrantClient = new QdrantClient({
      url: config.url,
      apiKey: config.apiKey,
      timeout: config.timeoutMs,
      checkCompatibility: true,
    });
  }
  return globalForQdrant.qdrantClient;
}

export const QDRANT_QUERY_SUPPORTED = true;
