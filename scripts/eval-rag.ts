import "dotenv/config";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { Prisma } from "@/lib/generated/prisma/client";
import { resolveGenerationConfig } from "@/lib/generation/config";
import { generateGroundedAnswer } from "@/lib/generation/service";
import { evaluateRag } from "@/lib/eval/runner";
import { hybridRetrieve } from "@/lib/retrieval/hybrid";
import { resolveEmbeddingConfig } from "@/lib/embeddings/config";
import { resolveRerankConfig } from "@/lib/reranking/config";
import { resolveRetrievalConfig } from "@/lib/retrieval/config";

function kValue(): number {
  const parsed = z.coerce.number().int().min(1).max(20).safeParse(process.env.NEXO_EVAL_K ?? 5);
  return parsed.success ? parsed.data : 5;
}

async function findChunksByMarkers(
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

async function main(): Promise<void> {
  if (process.env.NEXO_RUN_EVAL !== "1") {
    console.log("RAG evaluation skipped (set NEXO_RUN_EVAL=1 to execute).");
    return;
  }

  const kb = z.uuid().safeParse(process.env.NEXO_EVAL_KNOWLEDGE_BASE_ID);
  const userId = process.env.NEXO_EVAL_USER_ID;
  if (!kb.success || !userId) {
    throw new Error("NEXO_EVAL_KNOWLEDGE_BASE_ID (uuid) and NEXO_EVAL_USER_ID are required");
  }

  const k = kValue();
  const generation = resolveGenerationConfig();
  const embedding = resolveEmbeddingConfig();
  const retrieval = resolveRetrievalConfig();
  let rerankEnabled = false;
  try {
    rerankEnabled = resolveRerankConfig().enabled;
  } catch {
    rerankEnabled = false;
  }

  const report = await evaluateRag({
    label: process.env.NEXO_EVAL_LABEL?.trim() || "baseline",
    k,
    configFingerprint: {
      generationModel: generation.model,
      embeddingModel: embedding.model,
      embeddingDimensions: embedding.dimensions,
      retrievalTopK: retrieval.topK,
      rerankEnabled,
      promptVersion: process.env.NEXO_PROMPT_VERSION ?? "v1",
    },
    retrieve: async (testCase) => {
      const relevant = await findChunksByMarkers(kb.data, testCase.relevantMarkers);
      const irrelevant = await findChunksByMarkers(kb.data, testCase.irrelevantMarkers ?? []);
      const graded = {
        ...Object.fromEntries(relevant.map((id) => [id, 1])),
        ...Object.fromEntries(irrelevant.map((id) => [id, 0])),
      };
      const result = await hybridRetrieve({
        userId,
        query: testCase.question,
        knowledgeBaseId: kb.data,
        mode: "hybrid",
        config: { topK: k },
        hybridConfig: { denseTopK: k, keywordTopK: k * 2, finalTopK: k },
      });
      return {
        retrievedChunkIds: result.results.slice(0, k).map((chunk) => chunk.chunkId),
        gradedRelevance: graded,
        contextText: result.results
          .slice(0, k)
          .map((chunk) => `[SOURCE_${chunk.chunkId}]\n${chunk.content}`)
          .join("\n\n"),
        availableSources: result.results.slice(0, k).map((chunk) => ({
          documentId: chunk.documentId,
          chunkId: chunk.chunkId,
        })),
      };
    },
    generate: async (testCase) => {
      const result = await generateGroundedAnswer({
        userId,
        knowledgeBaseId: kb.data,
        query: testCase.question,
        history: testCase.history,
        topK: k,
      });
      return {
        answer: result.answer,
        citations: result.citations.map((citation) => ({
          documentId: citation.documentId,
          chunkId: citation.chunkId,
        })),
        insufficientContext: result.insufficientContext,
      };
    },
  });

  const directory = join(process.cwd(), "data", "eval");
  mkdirSync(directory, { recursive: true });
  const path = join(directory, `${report.label}-${Date.now()}.json`);
  writeFileSync(path, JSON.stringify(report, null, 2), "utf8");
  console.log(`RAG evaluation report written to ${path}`);
  console.table([
    {
      "P@K": report.retrieval.precisionAtK.toFixed(3),
      "R@K": report.retrieval.recallAtK.toFixed(3),
      "Hit@K": report.retrieval.hitRateAtK.toFixed(3),
      MRR: report.retrieval.mrr.toFixed(3),
      "nDCG@K": report.retrieval.ndcgAtK.toFixed(3),
      Faithfulness: report.generation.faithfulness.toFixed(3),
      "Citation correctness": report.generation.citationCorrectness.toFixed(3),
      "Hallucination rate": report.generation.hallucinationRate.toFixed(3),
    },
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
