import { z } from "zod";
import { NextResponse } from "next/server";
import { connection } from "next/server";
import { generateGroundedAnswer } from "@/lib/generation/service";
import { retrievalFilterInputSchema } from "@/lib/retrieval/filters/schema";
import { apiErrorResponse, parseRequest, requireUserId } from "@/lib/http";

const requestSchema = z.object({
  query: z.string().trim().min(1).max(1000),
  topK: z.number().int().positive().max(20).optional(),
  documentId: z.uuid().optional(),
  filters: retrievalFilterInputSchema.optional(),
  retrievalMode: z.enum(["hybrid", "dense", "keyword"]).optional(),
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

    const result = await generateGroundedAnswer({
      userId,
      knowledgeBaseId,
      query: body.query,
      topK: body.topK,
      documentId: body.documentId,
      filters: body.filters,
      retrievalMode: body.retrievalMode,
    });

    return NextResponse.json(result);
  } catch (error) {
    return apiErrorResponse(error);
  }
}
