import { z } from "zod";
import { NextResponse } from "next/server";
import { connection } from "next/server";
import { hybridRetrieve } from "@/lib/retrieval/hybrid";
import { multiQueryHybridRetrieve } from "@/lib/retrieval/multi-query";
import { retrievalFilterInputSchema } from "@/lib/retrieval/filters/schema";
import { directQueryRewrite, rewriteQuery } from "@/lib/query-rewriting/service";
import { resolveRerankConfig } from "@/lib/reranking/config";
import { rerankChunks } from "@/lib/reranking/service";
import { resolveMMRConfig } from "@/lib/mmr/config";
import { mmrSelect } from "@/lib/mmr/service";
import { apiErrorResponse, parseRequest, requireUserId } from "@/lib/http";
import type { RetrievalQueryInput } from "@/lib/retrieval/types";
import type { RerankConfig, RerankDiagnostics } from "@/lib/reranking/types";
import type { MMRConfig, MMRDiagnostics } from "@/lib/mmr/types";

const historySchema = z
  .array(
    z.object({
      role: z.enum(["user", "assistant"]),
      content: z.string().trim().min(1).max(4000),
    }),
  )
  .max(12);

const requestSchema = z.object({
  query: z.string().trim().min(1).max(1000),
  topK: z.number().int().positive().max(20).optional(),
  documentId: z.uuid().optional(),
  filters: retrievalFilterInputSchema.optional(),
  retrievalMode: z.enum(["hybrid", "dense", "keyword"]).optional(),
  history: historySchema.optional(),
  rewriteQuery: z.boolean().optional(),
  rerank: z.boolean().optional(),
  mmr: z.boolean().optional(),
});

const paramsSchema = z.object({
  id: z.uuid(),
});

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: Request, context: RouteContext) {
  await connection();
  try {
    const userId = await requireUserId();
    const { id } = await context.params;
    const knowledgeBaseId = parseRequest(paramsSchema, { id }).id;
    const body = parseRequest(requestSchema, await request.json());

    const queryRewrite =
      body.rewriteQuery === false
        ? directQueryRewrite(body.query)
        : await rewriteQuery({ query: body.query, history: body.history });
    const searchQueries =
      queryRewrite.searchQueries.length > 0 ? queryRewrite.searchQueries : [body.query];

    let rerankConfig: RerankConfig;
    try {
      rerankConfig = resolveRerankConfig({
        ...(body.rerank !== undefined ? { enabled: body.rerank } : {}),
      });
    } catch {
      rerankConfig = resolveRerankConfig({ enabled: false });
    }

    let mmrConfig: MMRConfig;
    try {
      mmrConfig = resolveMMRConfig({
        ...(body.mmr !== undefined ? { enabled: body.mmr } : {}),
      });
    } catch {
      mmrConfig = resolveMMRConfig({ enabled: false });
    }

    const finalTopK = body.topK ?? (mmrConfig.enabled ? mmrConfig.finalTopK : 5);
    const candidateTopK = Math.max(
      finalTopK,
      mmrConfig.enabled ? mmrConfig.candidateTopK : finalTopK,
      rerankConfig.enabled ? rerankConfig.maxCandidates : finalTopK,
    );

    const retrievalInput: RetrievalQueryInput = {
      userId,
      query: searchQueries[0]!,
      knowledgeBaseId,
      filters: { ...(body.filters ?? {}), ...(body.documentId ? { documentId: body.documentId } : {}) },
      mode: body.retrievalMode,
      config: { topK: candidateTopK },
      hybridConfig: {
        denseTopK: candidateTopK,
        keywordTopK: Math.min(100, Math.max(10, candidateTopK * 2)),
        finalTopK: candidateTopK,
      },
    };

    const result =
      searchQueries.length > 1
        ? await multiQueryHybridRetrieve(
            { ...retrievalInput, queries: searchQueries },
            { maxQueries: searchQueries.length },
          )
        : await hybridRetrieve(retrievalInput);

    let results = result.results;
    let rerankDiagnostics: RerankDiagnostics | undefined;
    let mmrDiagnostics: MMRDiagnostics | undefined;
    const retrievalQuery = queryRewrite.rewrittenQuery || searchQueries[0] || body.query;

    if (rerankConfig.enabled) {
      const reranked = await rerankChunks({
        query: retrievalQuery,
        chunks: result.results,
        topN: mmrConfig.enabled ? candidateTopK : finalTopK,
        config: rerankConfig,
        knowledgeBaseId,
        ...(result.results[0]?.organizationId
          ? { organizationId: result.results[0].organizationId }
          : {}),
      });
      results = reranked.results;
      rerankDiagnostics = reranked.diagnostics;
    }

    if (mmrConfig.enabled) {
      const diversified = await mmrSelect({
        query: retrievalQuery,
        chunks: results,
        topK: finalTopK,
        config: mmrConfig,
        knowledgeBaseId,
        ...(results[0]?.organizationId
          ? { organizationId: results[0].organizationId }
          : {}),
      });
      results = diversified.results;
      mmrDiagnostics = diversified.diagnostics;
    } else {
      results = results.slice(0, finalTopK);
    }

    return NextResponse.json({
      ...result,
      results,
      ...(rerankDiagnostics ? { rerank: rerankDiagnostics } : {}),
      ...(mmrDiagnostics ? { mmr: mmrDiagnostics } : {}),
      queryRewrite,
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
