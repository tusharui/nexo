import { z } from "zod";
import { NextResponse } from "next/server";
import { connection } from "next/server";
import { prisma } from "@/lib/db";
import { NotFoundError, requireMembership } from "@/lib/db/access";
import { executeQuery } from "@/lib/query/engine";
import { retrievalFilterInputSchema } from "@/lib/retrieval/filters/schema";
import { apiErrorResponse, parseRequest, requireUserId } from "@/lib/http";
import { readJsonWithLimit } from "@/lib/security/request";
import { enforceQueryRateLimit } from "@/lib/rate-limit";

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
  conversationId: z.uuid().optional(),
  history: historySchema.optional(),
  rewriteQuery: z.boolean().optional(),
  rerank: z.boolean().optional(),
  mmr: z.boolean().optional(),
  persist: z.boolean().default(false),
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
    const body = parseRequest(requestSchema, await readJsonWithLimit(request));

    const knowledgeBase = await prisma.knowledgeBase.findUnique({
      where: { id: knowledgeBaseId },
      select: { organizationId: true },
    });
    if (!knowledgeBase) {
      throw new NotFoundError("Knowledge base not found in this organization");
    }
    await requireMembership(knowledgeBase.organizationId, userId);
    enforceQueryRateLimit(`${userId}:${knowledgeBaseId}`);

    const result = await executeQuery({
      userId,
      organizationId: knowledgeBase.organizationId,
      knowledgeBaseId,
      query: body.query,
      conversationId: body.conversationId,
      history: body.history,
      documentId: body.documentId,
      filters: body.filters,
      topK: body.topK,
      retrievalMode: body.retrievalMode,
      rerank: body.rerank,
      mmr: body.mmr,
      persist: body.persist,
      ...(body.rewriteQuery === false
        ? { rewriteConfig: { enabled: false } as never }
        : {}),
    });

    return NextResponse.json(result);
  } catch (error) {
    return apiErrorResponse(error);
  }
}
