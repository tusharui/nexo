import "dotenv/config";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { Prisma } from "@/lib/generated/prisma/client";
import { hybridRetrieve } from "@/lib/retrieval/hybrid";
import { evaluationDataset } from "@/lib/retrieval/eval/dataset";
import { evaluateRuns, type EvalRun } from "@/lib/retrieval/eval/metrics";
import type { RetrievalMode } from "@/lib/retrieval/types";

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

async function runMethod(
  mode: RetrievalMode,
  userId: string,
  knowledgeBaseId: string,
  query: string,
): Promise<string[]> {
  const response = await hybridRetrieve({
    userId,
    query,
    knowledgeBaseId,
    mode,
    hybridConfig: {
      denseTopK: 10,
      keywordTopK: 20,
      finalTopK: 10,
      rrfConstant: 60,
    },
  });
  return response.results.map((chunk) => chunk.chunkId);
}

function format(runs: EvalRun[]): Record<string, string> {
  const metrics = evaluateRuns(runs);
  return {
    "Recall@5": metrics.recallAt5.toFixed(3),
    "Recall@10": metrics.recallAt10.toFixed(3),
    "Precision@5": metrics.precisionAt5.toFixed(3),
    MRR: metrics.mrr.toFixed(3),
    "nDCG@5": metrics.ndcgAt5.toFixed(3),
  };
}

async function main(): Promise<void> {
  if (process.env.NEXO_RUN_EVAL !== "1") {
    console.log("Retrieval evaluation skipped (set NEXO_RUN_EVAL=1 to execute).");
    return;
  }

  const kb = z.uuid().safeParse(process.env.NEXO_EVAL_KNOWLEDGE_BASE_ID);
  const userId = process.env.NEXO_EVAL_USER_ID;
  if (!kb.success || !userId) {
    throw new Error("NEXO_EVAL_KNOWLEDGE_BASE_ID (uuid) and NEXO_EVAL_USER_ID are required");
  }

  const modes: RetrievalMode[] = ["dense", "keyword", "hybrid"];
  const runs: Record<RetrievalMode, EvalRun[]> = {
    dense: [],
    keyword: [],
    hybrid: [],
  };
  const unresolved: string[] = [];

  for (const item of evaluationDataset) {
    const relevantChunkIds = await resolveRelevantChunkIds(kb.data, item.markers);
    if (relevantChunkIds.length === 0) {
      unresolved.push(item.query);
      continue;
    }
    for (const mode of modes) {
      const retrievedChunkIds = await runMethod(mode, userId, kb.data, item.query);
      runs[mode].push({ query: item.query, retrievedChunkIds, relevantChunkIds });
    }
  }

  console.log(`Evaluated ${runs.hybrid.length} of ${evaluationDataset.length} questions.`);
  if (unresolved.length > 0) {
    console.log(`Unresolved ground truth (${unresolved.length}):`);
    for (const query of unresolved) console.log(`  - ${query}`);
  }

  for (const mode of modes) {
    console.log(`\n${mode.toUpperCase()}`);
    console.table([format(runs[mode])]);
  }
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "Evaluation failed");
    process.exitCode = 1;
  })
  .finally(() => {
    void prisma.$disconnect();
  });
