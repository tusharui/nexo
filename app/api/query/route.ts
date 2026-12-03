import { NextResponse } from "next/server";
import { z } from "zod";
import { getKnowledgeBase, requireMembership } from "@/lib/db/access";
import { NotFoundError } from "@/lib/db/access";
import { executeQuery } from "@/lib/query/engine";
import { retrievalFilterInputSchema } from "@/lib/retrieval/filters/schema";
import { apiErrorResponse, parseRequest, requireUserId } from "@/lib/http";
import { readJsonWithLimit } from "@/lib/security/request";
import { enforceQueryRateLimit } from "@/lib/rate-limit";

const requestSchema = z.object({
  organizationId: z.uuid(),
  knowledgeBaseId: z.uuid(),
  question: z.string().min(1).max(20_000),
  conversationId: z.uuid().optional(),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().min(1).max(8000),
      }),
    )
    .max(20)
    .optional(),
  documentId: z.uuid().optional(),
  filters: retrievalFilterInputSchema.optional(),
  topK: z.number().int().positive().max(20).optional(),
  retrievalMode: z.enum(["hybrid", "dense", "keyword"]).optional(),
  rerank: z.boolean().optional(),
  mmr: z.boolean().optional(),
  persist: z.boolean().default(false),
});

export async function POST(request: Request) {
  try {
    const userId = await requireUserId();
    const body = parseRequest(requestSchema, await readJsonWithLimit(request));
    enforceQueryRateLimit(`${userId}:${body.knowledgeBaseId}`);
    await requireMembership(body.organizationId, userId);
    const knowledgeBase = await getKnowledgeBase(
      body.organizationId,
      userId,
      body.knowledgeBaseId,
    );
    if (!knowledgeBase) {
      throw new NotFoundError("Knowledge base not found in this organization");
    }

    const result = await executeQuery({
      userId,
      organizationId: body.organizationId,
      knowledgeBaseId: body.knowledgeBaseId,
      query: body.question,
      conversationId: body.conversationId,
      history: body.history,
      documentId: body.documentId,
      filters: body.filters,
      topK: body.topK,
      retrievalMode: body.retrievalMode,
      rerank: body.rerank,
      mmr: body.mmr,
      persist: body.persist,
    });

    return NextResponse.json(result);
  } catch (error) {
    return apiErrorResponse(error);
  }
}
