import { connection, NextResponse } from "next/server";
import { createKnowledgeBase, listKnowledgeBases } from "@/lib/db/access";
import {
  apiErrorResponse,
  parseRequest,
  requireUserId,
} from "@/lib/http";
import {
  knowledgeBaseCreateSchema,
  organizationQuerySchema,
} from "@/lib/documents/schema";

export async function GET(request: Request) {
  await connection();
  try {
    const userId = await requireUserId();
    const params = Object.fromEntries(new URL(request.url).searchParams.entries());
    const query = parseRequest(organizationQuerySchema, params);
    const knowledgeBases = await listKnowledgeBases(query.organizationId, userId);
    return NextResponse.json({ knowledgeBases });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const userId = await requireUserId();
    const body = parseRequest(knowledgeBaseCreateSchema, await request.json());
    const knowledgeBase = await createKnowledgeBase(
      body.organizationId,
      userId,
      { name: body.name, description: body.description ?? null },
    );
    return NextResponse.json({ knowledgeBase }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
