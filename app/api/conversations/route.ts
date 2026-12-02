import { NextResponse } from "next/server";
import { connection } from "next/server";
import { createConversation, listConversations } from "@/lib/db/access";
import { getAuthorizedKnowledgeBase } from "@/lib/retrieval/persistence";
import { z } from "zod";
import { apiErrorResponse, parseRequest, requireUserId } from "@/lib/http";

const querySchema = z.object({
  organizationId: z.uuid(),
  knowledgeBaseId: z.uuid().optional(),
});

const createSchema = z.object({
  organizationId: z.uuid(),
  knowledgeBaseId: z.uuid(),
  title: z.string().trim().min(1).max(300).optional(),
});

export async function GET(request: Request) {
  await connection();
  try {
    const userId = await requireUserId();
    const params = Object.fromEntries(new URL(request.url).searchParams.entries());
    const query = parseRequest(querySchema, params);
    const conversations = await listConversations(
      query.organizationId,
      userId,
      query.knowledgeBaseId,
    );
    return NextResponse.json({ conversations });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(request: Request) {
  await connection();
  try {
    const userId = await requireUserId();
    const body = parseRequest(createSchema, await request.json());
    const knowledgeBase = await getAuthorizedKnowledgeBase(userId, body.knowledgeBaseId);
    if (!knowledgeBase || knowledgeBase.organizationId !== body.organizationId) {
      throw new (await import("@/lib/db/access").then((m) => m.NotFoundError))(
        "Knowledge base not found in this organization",
      );
    }
    const conversation = await createConversation(body.organizationId, userId, {
      knowledgeBaseId: body.knowledgeBaseId,
      title: body.title ?? "New conversation",
    });
    return NextResponse.json({ conversation }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
