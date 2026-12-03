import "dotenv/config";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { Prisma } from "@/lib/generated/prisma/client";
import { hybridRetrieve } from "@/lib/retrieval/hybrid";
import { evaluationDataset } from "@/lib/retrieval/eval/dataset";
import { resolveRerankConfig } from "@/lib/reranking/config";
import { summarizeRerankRuns, type RerankEvalRun } from "@/lib/reranking/eval";
import { rerankChunks } from "@/lib/reranking/service";
import type { RerankConfig } from "@/lib/reranking/types";

const candidateTopK = 20;
const finalTopK = 10;

async function resolveRelevantChunkIds(
  knowledgeBaseId: string,
  markers: string[],
): Promise<string[]> {
  const ids = new Set<string>();
  for (const marker of markers) {
    const rows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT c."id" AS id
      FROM "DocumentChunk" c
      JOIN "Document" d ON d."id" = c."documentId"
      WHERE d."knowledgeBaseId" = ${knowledgeBaseId}::uuid
        AND c."content" ILIKE '%' || ${marker} || '%'
      LIMIT 50
    `);
    for (const row of rows) ids.add(row.id);
  }
  return [...ids];
}

async function retrieveCandidates(
  userId: string,
  knowledgeBaseId: string,
  query: string,
) {
  return hybridRetrieve({
    userId,
    query,
    knowledgeBaseId,
    hybridConfig: {
      denseTopK: candidateTopK,
      keywordTopK: candidateTopK * 2,
      finalTopK: candidateTopK,
      rrfConstant: 60,
    },
  });
}

async function runBaseline(
  userId: string,
  knowledgeBaseId: string,
  query: string,
): Promise<{ ids: string[]; latencyMs: number; costUsd: number }> {
  const started = Date.now();
  const response = await retrieveCandidates(userId, knowledgeBaseId, query);
  return {
    ids: response.results.slice(0, finalTopK).map((chunk) => chunk.chunkId),
    latencyMs: Date.now() - started,
    costUsd: 0,
  };
}

async function runReranked(
  userId: string,
  knowledgeBaseId: string,
  query: string,
  config: RerankConfig,
): Promise<{ ids: string[]; latencyMs: number; costUsd: number }> {
  const started = Date.now();
  const response = await retrieveCandidates(userId, knowledgeBaseId, query);
  const reranked = await rerankChunks({
    query,
    chunks: response.results,
    topN: finalTopK,
    config,
    knowledgeBaseId,
    ...(response.results[0]?.organizationId
      ? { organizationId: response.results[0].organizationId }
      : {}),
  });
  return {
    ids: reranked.results.map((chunk) => chunk.chunkId),
    latencyMs: Date.now() - started,
    costUsd: reranked.diagnostics.estimatedCostUsd,
  };
}

function format(runs: RerankEvalRun[]): Record<string, string> {
  const summary = summarizeRerankRuns(runs);
  return {
    "Recall@5": summary.metrics.recallAt5.toFixed(3),
    "Precision@5": summary.metrics.precisionAt5.toFixed(3),
    MRR: summary.metrics.mrr.toFixed(3),
    "nDCG@5": summary.metrics.ndcgAt5.toFixed(3),
    "Avg latency (ms)": summary.averageLatencyMs.toFixed(1),
    "Avg cost (USD)": summary.averageCostUsd.toFixed(6),
  };
}

async function main(): Promise<void> {
  if (process.env.NEXO_RUN_EVAL !== "1") {
    console.log("Reranking evaluation skipped (set NEXO_RUN_EVAL=1 to execute).");
    return;
  }

  const kb = z.uuid().safeParse(process.env.NEXO_EVAL_KNOWLEDGE_BASE_ID);
  const userId = process.env.NEXO_EVAL_USER_ID;
  if (!kb.success || !userId) {
    throw new Error("NEXO_EVAL_KNOWLEDGE_BASE_ID (uuid) and NEXO_EVAL_USER_ID are required");
  }

  const rerankConfig = resolveRerankConfig();
  if (!rerankConfig.enabled) {
    console.log("Reranking evaluation skipped (set NEXO_RERANKING_ENABLED=true to execute).");
    return;
  }
  if (rerankConfig.provider === "cohere" && !process.env.COHERE_API_KEY) {
    throw new Error("COHERE_API_KEY is required for the Cohere reranking evaluation");
  }

  const baselineRuns: RerankEvalRun[] = [];
  const rerankedRuns: RerankEvalRun[] = [];
  const unresolved: string[] = [];

  for (const item of evaluationDataset) {
    const relevantChunkIds = await resolveRelevantChunkIds(kb.data, item.markers);
    if (relevantChunkIds.length === 0) {
      unresolved.push(item.query);
      continue;
    }

    const baseline = await runBaseline(userId, kb.data, item.query);
    baselineRuns.push({
      query: item.query,
      retrievedChunkIds: baseline.ids,
      relevantChunkIds,
      latencyMs: baseline.latencyMs,
      costUsd: baseline.costUsd,
    });

    const reranked = await runReranked(userId, kb.data, item.query, rerankConfig);
    rerankedRuns.push({
      query: item.query,
      retrievedChunkIds: reranked.ids,
      relevantChunkIds,
      latencyMs: reranked.latencyMs,
      costUsd: reranked.costUsd,
    });
  }

  console.log(`Evaluated ${baselineRuns.length} of ${evaluationDataset.length} questions.`);
  if (unresolved.length > 0) {
    console.log(`Unresolved ground truth (${unresolved.length}):`);
    for (const query of unresolved) console.log(`  - ${query}`);
  }

  console.table([
    { method: "hybrid", ...format(baselineRuns) },
    { method: "hybrid+rerank", ...format(rerankedRuns) },
  ]);
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "Evaluation failed");
    process.exitCode = 1;
  })
  .finally(() => {
    void prisma.$disconnect();
  });
