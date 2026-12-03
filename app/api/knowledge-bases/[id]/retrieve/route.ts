import { z } from "zod";
import { NextResponse } from "next/server";
import { connection } from "next/server";
import { hybridRetrieve } from "@/lib/retrieval/hybrid";
import { multiQueryHybridRetrieve } from "@/lib/retrieval/multi-query";
import { retrievalFilterInputSchema } from "@/lib/retrieval/filters/schema";
import { directQueryRewrite, rewriteQuery } from "@/lib/query-rewriting/service";
import { apiErrorResponse, parseRequest, requireUserId } from "@/lib/http";
import type { RetrievalQueryInput } from "@/lib/retrieval/types";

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

    const retrievalInput: RetrievalQueryInput = {
      userId,
      query: searchQueries[0]!,
      knowledgeBaseId,
      filters: { ...(body.filters ?? {}), ...(body.documentId ? { documentId: body.documentId } : {}) },
      mode: body.retrievalMode,
      hybridConfig: body.topK
        ? {
            denseTopK: body.topK,
            keywordTopK: Math.min(100, Math.max(10, body.topK * 2)),
            finalTopK: body.topK,
          }
        : undefined,
    };

    const result =
      searchQueries.length > 1
        ? await multiQueryHybridRetrieve(
            { ...retrievalInput, queries: searchQueries },
            { maxQueries: searchQueries.length },
          )
        : await hybridRetrieve(retrievalInput);

    return NextResponse.json({ ...result, queryRewrite });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
