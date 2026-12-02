import { QdrantClient } from "@qdrant/js-client-rest";
import { QdrantError } from "@/lib/qdrant/errors";
import type { QdrantConfig } from "@/lib/qdrant/types";

interface CollectionVectorConfig {
  size: number;
  distance: string;
}

function getVectorConfig(info: unknown): CollectionVectorConfig | null {
  const vectors = (info as { config?: { params?: { vectors?: unknown } } })?.config?.params?.vectors;
  if (vectors && typeof vectors === "object" && "size" in vectors && "distance" in vectors) {
    const candidate = vectors as { size?: unknown; distance?: unknown };
    if (typeof candidate.size === "number" && typeof candidate.distance === "string") {
      return { size: candidate.size, distance: candidate.distance };
    }
  }
  if (vectors && typeof vectors === "object") {
    const first = Object.values(vectors)[0] as { size?: unknown; distance?: unknown } | undefined;
    if (first && typeof first.size === "number" && typeof first.distance === "string") {
      return { size: first.size, distance: first.distance };
    }
  }
  return null;
}

function isNotFoundError(error: unknown): boolean {
  const candidate = error as { status?: unknown; response?: { status?: unknown }; message?: unknown };
  if (candidate?.status === 404 || candidate?.response?.status === 404) return true;
  return typeof candidate?.message === "string" && /not found|404/i.test(candidate.message);
}

function isAlreadyExistsError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /already exists|exists/i.test(message);
}

export async function ensureQdrantCollection(
  client: QdrantClient,
  config: QdrantConfig,
): Promise<void> {
  let info: unknown;
  try {
    info = await client.getCollection(config.collectionName);
  } catch (error) {
    if (!isNotFoundError(error)) {
      throw new QdrantError(
        "INTERNAL_ERROR",
        "Could not inspect the Qdrant collection",
      );
    }
    info = null;
  }

  if (info) {
    const vectors = getVectorConfig(info);
    if (!vectors || vectors.size !== config.vectorSize || vectors.distance !== "Cosine") {
      throw new QdrantError(
        "COLLECTION_INCOMPATIBLE",
        "Existing Qdrant collection has incompatible vector configuration",
        false,
      );
    }
  } else {
    await client.createCollection(config.collectionName, {
      vectors: {
        size: config.vectorSize,
        distance: "Cosine",
      },
      timeout: config.timeoutMs,
    });
  }

  for (const fieldName of ["organizationId", "knowledgeBaseId", "documentId"]) {
    try {
      await client.createPayloadIndex(
        config.collectionName,
        {
          field_name: fieldName,
          field_schema: "keyword",
          wait: true,
        },
      );
    } catch (error) {
      if (!isAlreadyExistsError(error)) {
        throw new QdrantError(
          "INTERNAL_ERROR",
          `Could not create payload index for ${fieldName}`,
        );
      }
    }
  }
}
