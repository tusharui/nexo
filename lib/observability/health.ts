import { prisma } from "@/lib/db";
import { getQdrantClient, getQdrantConfig } from "@/lib/qdrant/client";
import { createCorrelationId } from "@/lib/observability/log";

export interface HealthDependencyProbes {
  database: () => Promise<void>;
  vectorStore: () => Promise<void>;
  storage: () => boolean;
  generation: () => boolean;
  jobs: () => boolean;
}

export interface HealthReport {
  status: "ok" | "degraded";
  correlationId: string;
  checks: Record<string, "ok" | "unavailable">;
  checkedAt: string;
}

const defaultProbes: HealthDependencyProbes = {
  database: async () => {
    await prisma.$queryRaw`SELECT 1`;
  },
  vectorStore: async () => {
    const config = getQdrantConfig();
    await getQdrantClient().getCollection(config.collectionName);
  },
  storage: () => Boolean(process.env.BLOB_READ_WRITE_TOKEN),
  generation: () =>
    Boolean(process.env.GEMINI_API_KEY?.trim() || process.env.GROQ_API_KEY?.trim()),
  jobs: () =>
    process.env.NODE_ENV !== "production" ||
    Boolean(process.env.INNGEST_EVENT_KEY && process.env.INNGEST_SIGNING_KEY),
};

export async function checkHealth(
  probes: HealthDependencyProbes = defaultProbes,
): Promise<HealthReport> {
  const [database, vectorStore] = await Promise.allSettled([
    probes.database(),
    probes.vectorStore(),
  ]);

  const checks: HealthReport["checks"] = {
    database: database.status === "fulfilled" ? "ok" : "unavailable",
    vectorStore: vectorStore.status === "fulfilled" ? "ok" : "unavailable",
    storage: probes.storage() ? "ok" : "unavailable",
    generation: probes.generation() ? "ok" : "unavailable",
    jobs: probes.jobs() ? "ok" : "unavailable",
  };

  const critical = checks.database === "unavailable" || checks.vectorStore === "unavailable";
  return {
    status: critical ? "degraded" : "ok",
    correlationId: createCorrelationId("health"),
    checks,
    checkedAt: new Date().toISOString(),
  };
}
