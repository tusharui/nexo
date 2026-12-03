import "dotenv/config";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { authorizeUpload } from "@/lib/documents/service";
import { executeQuery } from "@/lib/query/engine";
import type { GenerationResult } from "@/lib/generation/types";
import { getQueryCacheStats, clearQueryCache } from "@/lib/query/cache";

const schema = z.object({
  NEXO_LOAD_QUERIES: z.coerce.number().int().min(1).max(10_000).default(200),
  NEXO_LOAD_CONCURRENCY: z.coerce.number().int().min(1).max(200).default(20),
  NEXO_LOAD_UPLOADS: z.coerce.number().int().min(0).max(10_000).default(50),
  NEXO_LOAD_LATENCY_MS: z.coerce.number().int().min(0).max(5000).default(40),
});

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)];
}

const answer: GenerationResult = {
  answer: "Hybrid search combines dense and keyword retrieval.",
  citations: [],
  insufficientContext: false,
};

async function main(): Promise<void> {
  const config = schema.parse(process.env);
  clearQueryCache();
  const started = Date.now();
  const latencies: number[] = [];
  const errors: string[] = [];
  let next = 0;

  async function worker(): Promise<void> {
    while (next < config.NEXO_LOAD_QUERIES) {
      const index = next++;
      const at = Date.now();
      try {
        await executeQuery(
          {
            userId: `load_user_${index % 10}`,
            organizationId: "11111111-1111-4111-8111-111111111111",
            knowledgeBaseId: "22222222-2222-4222-8222-222222222222",
            query: `What is hybrid search? question ${index % 25}`,
          },
          {
            generate: async () => {
              await new Promise((resolve) =>
                setTimeout(resolve, config.NEXO_LOAD_LATENCY_MS + (index % 7)),
              );
              return answer;
            },
          },
        );
        latencies.push(Date.now() - at);
      } catch (error) {
        errors.push(error instanceof Error ? error.message : "Unknown error");
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(config.NEXO_LOAD_CONCURRENCY, config.NEXO_LOAD_QUERIES) }, () => worker()),
  );
  const queryDurationMs = Date.now() - started;

  const uploadStarted = Date.now();
  const uploadErrors: string[] = [];
  await Promise.all(
    Array.from({ length: config.NEXO_LOAD_UPLOADS }, (_, index) =>
      authorizeUpload(
        {
          organizationId: "11111111-1111-4111-8111-111111111111",
          knowledgeBaseId: "22222222-2222-4222-8222-222222222222",
          userId: `load_uploader_${index % 10}`,
          file: {
            filename: `load-${index}.txt`,
            mimeType: "text/plain",
            size: 1024,
          },
        },
        {
          createDocument: async (_org, _user, input) => ({
            id: input.id ?? "",
            storageKey: input.storageKey,
          }),
          rateLimiter: () => undefined,
        },
      ).catch((error: unknown) => {
        uploadErrors.push(error instanceof Error ? error.message : "Upload failed");
      }),
    ),
  );

  const report = {
    environment: {
      node: process.version,
      queries: config.NEXO_LOAD_QUERIES,
      concurrency: config.NEXO_LOAD_CONCURRENCY,
      uploads: config.NEXO_LOAD_UPLOADS,
      simulatedProviderLatencyMs: config.NEXO_LOAD_LATENCY_MS,
    },
    queries: {
      durationMs: queryDurationMs,
      requestsPerSecond: config.NEXO_LOAD_QUERIES / Math.max(1, queryDurationMs / 1000),
      p50Ms: percentile(latencies, 50),
      p95Ms: percentile(latencies, 95),
      p99Ms: percentile(latencies, 99),
      errorRate: errors.length / Math.max(1, config.NEXO_LOAD_QUERIES),
      errors: errors.slice(0, 10),
      cache: getQueryCacheStats(),
    },
    uploads: {
      durationMs: Date.now() - uploadStarted,
      errorRate: uploadErrors.length / Math.max(1, config.NEXO_LOAD_UPLOADS),
      errors: uploadErrors.slice(0, 10),
    },
  };

  const directory = join(process.cwd(), "data", "load");
  mkdirSync(directory, { recursive: true });
  const path = join(directory, `report-${Date.now()}.json`);
  writeFileSync(path, JSON.stringify(report, null, 2), "utf8");
  console.log(`Load test report written to ${path}`);
  console.table([
    {
      RPS: report.queries.requestsPerSecond.toFixed(1),
      "P50 ms": report.queries.p50Ms,
      "P95 ms": report.queries.p95Ms,
      "P99 ms": report.queries.p99Ms,
      "Error rate": report.queries.errorRate.toFixed(3),
      "Cache hit rate": report.queries.cache.hitRate.toFixed(3),
    },
  ]);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Load test failed");
  process.exitCode = 1;
});
