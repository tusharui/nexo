import "dotenv/config";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { Prisma } from "@/lib/generated/prisma/client";
import { hybridRetrieve } from "@/lib/retrieval/hybrid";
import { multiQueryHybridRetrieve } from "@/lib/retrieval/multi-query";
import { rewriteQuery } from "@/lib/query-rewriting/service";
import { queryRewriteEvaluationDataset } from "@/lib/query-rewriting/eval/dataset";
import {
  formatMetrics,
  metricDelta,
  summarizeQueryRewriteUsage,
} from "@/lib/query-rewriting/eval/metrics";
import { evaluateRuns, type EvalRun, type EvalMetrics } from "@/lib/retrieval/eval/metrics";
import type { QueryRewriteResult } from "@/lib/query-rewriting/types";

type Variant = "original" | "rewritten" | "multi_query";

const variants: Variant[] = ["original", "rewritten", "multi_query"];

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

async function runQuery(
  userId: string,
  knowledgeBaseId: string,
  query: string,
): Promise<string[]> {
  const response = await hybridRetrieve({
    userId,
    query,
    knowledgeBaseId,
    hybridConfig: {
      denseTopK: 10,
      keywordTopK: 20,
      finalTopK: 10,
      rrfConstant: 60,
    },
  });
  return response.results.map((chunk) => chunk.chunkId);
}

async function runMultiQuery(
  userId: string,
  knowledgeBaseId: string,
  queries: string[],
): Promise<string[]> {
  const response = await multiQueryHybridRetrieve(
    {
      userId,
      query: queries[0] ?? "",
      knowledgeBaseId,
      queries,
      hybridConfig: {
        denseTopK: 10,
        keywordTopK: 20,
        finalTopK: 10,
        rrfConstant: 60,
      },
    },
    { maxQueries: Math.max(1, queries.length) },
  );
  return response.results.map((chunk) => chunk.chunkId);
}

function percentDelta(baseline: EvalMetrics, candidate: EvalMetrics): Record<string, string> {
  const delta = metricDelta(baseline, candidate);
  return {
    "Recall@5": `${(delta.recallAt5 * 100).toFixed(1)} pp`,
    "Recall@10": `${(delta.recallAt10 * 100).toFixed(1)} pp`,
    "Precision@5": `${(delta.precisionAt5 * 100).toFixed(1)} pp`,
    MRR: `${(delta.mrr * 100).toFixed(1)} pp`,
    "nDCG@5": `${(delta.ndcgAt5 * 100).toFixed(1)} pp`,
  };
}

async function main(): Promise<void> {
  if (process.env.NEXO_RUN_EVAL !== "1") {
    console.log("Query rewriting evaluation skipped (set NEXO_RUN_EVAL=1 to execute).");
    return;
  }

  const kb = z.uuid().safeParse(process.env.NEXO_EVAL_KNOWLEDGE_BASE_ID);
  const userId = process.env.NEXO_EVAL_USER_ID;
  if (!kb.success || !userId) {
    throw new Error("NEXO_EVAL_KNOWLEDGE_BASE_ID (uuid) and NEXO_EVAL_USER_ID are required");
  }

  const runs: Record<Variant, EvalRun[]> = {
    original: [],
    rewritten: [],
    multi_query: [],
  };
  const retrievalLatency: Record<Variant, number[]> = {
    original: [],
    rewritten: [],
    multi_query: [],
  };
  const rewriteResults: QueryRewriteResult[] = [];
  const unresolved: string[] = [];
  let typeMatches = 0;

  for (const item of queryRewriteEvaluationDataset) {
    const relevantChunkIds = await resolveRelevantChunkIds(kb.data, item.markers);
    if (relevantChunkIds.length === 0) {
      unresolved.push(item.id);
      continue;
    }

    const rewritten = await rewriteQuery({
      query: item.query,
      history: item.history,
    });
    rewriteResults.push(rewritten);
    if (rewritten.queryType === item.expectedQueryType) typeMatches += 1;

    const originalStarted = Date.now();
    const originalIds = await runQuery(userId, kb.data, item.query);
    retrievalLatency.original.push(Date.now() - originalStarted);

    const rewrittenStarted = Date.now();
    const rewrittenIds = await runQuery(userId, kb.data, rewritten.rewrittenQuery);
    retrievalLatency.rewritten.push(Date.now() - rewrittenStarted);

    const multiStarted = Date.now();
    const multiIds = await runMultiQuery(userId, kb.data, rewritten.searchQueries);
    retrievalLatency.multi_query.push(Date.now() - multiStarted);

    runs.original.push({
      query: item.query,
      retrievedChunkIds: originalIds,
      relevantChunkIds,
    });
    runs.rewritten.push({
      query: rewritten.rewrittenQuery,
      retrievedChunkIds: rewrittenIds,
      relevantChunkIds,
    });
    runs.multi_query.push({
      query: rewritten.searchQueries.join(" | "),
      retrievedChunkIds: multiIds,
      relevantChunkIds,
    });
  }

  const metrics: Record<Variant, EvalMetrics> = {
    original: evaluateRuns(runs.original),
    rewritten: evaluateRuns(runs.rewritten),
    multi_query: evaluateRuns(runs.multi_query),
  };

  console.log(
    `Evaluated ${runs.original.length} of ${queryRewriteEvaluationDataset.length} cases.`,
  );
  if (unresolved.length > 0) {
    console.log(`Unresolved ground truth (${unresolved.length}): ${unresolved.join(", ")}`);
  }

  console.table(
    Object.fromEntries(
      variants.map((variant) => [
        variant,
        {
          ...formatMetrics(metrics[variant]),
          "Avg retrieval ms": (
            retrievalLatency[variant].reduce((sum, value) => sum + value, 0) /
            Math.max(1, retrievalLatency[variant].length)
          ).toFixed(1),
        },
      ]),
    ),
  );

  console.table({
    rewritten: percentDelta(metrics.original, metrics.rewritten),
    multi_query: percentDelta(metrics.original, metrics.multi_query),
  });

  const usage = summarizeQueryRewriteUsage(rewriteResults);
  console.table({
    rewriting: {
      Cases: usage.cases,
      "Model calls": usage.modelCalls,
      Fallbacks: usage.fallbackCount,
      Skipped: usage.skippedCount,
      "Prompt tokens": usage.totalPromptTokens,
      "Completion tokens": usage.totalCompletionTokens,
      "Total tokens": usage.totalTokens,
      "Total cost USD": usage.totalCostUsd.toFixed(6),
      "Avg latency ms": usage.averageLatencyMs.toFixed(1),
      "Avg cost per rewritten query USD":
        usage.averageCostPerRewrittenQueryUsd.toFixed(6),
      "Avg tokens per rewritten query":
        usage.averageTokensPerRewrittenQuery.toFixed(1),
      "Query type accuracy":
        rewriteResults.length === 0
          ? "0.000"
          : (typeMatches / rewriteResults.length).toFixed(3),
    },
  });
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "Evaluation failed");
    process.exitCode = 1;
  })
  .finally(() => {
    void prisma.$disconnect();
  });
