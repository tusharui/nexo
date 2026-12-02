import { z } from "zod";
import { NextResponse } from "next/server";
import { connection } from "next/server";
import { retrieveRelevantChunks } from "@/lib/retrieval/service";
import { apiErrorResponse, parseRequest, requireUserId } from "@/lib/http";

const requestSchema = z.object({
  query: z.string().trim().min(1).max(1000),
  topK: z.number().int().positive().max(20).optional(),
  documentId: z.uuid().optional(),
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

    const result = await retrieveRelevantChunks({
      userId,
      query: body.query,
      knowledgeBaseId,
      filters: body.documentId ? { documentId: body.documentId } : undefined,
      config: body.topK ? { topK: body.topK } : undefined,
    });

    return NextResponse.json(result);
  } catch (error) {
    return apiErrorResponse(error);
  }
}
