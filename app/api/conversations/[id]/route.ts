import { NextResponse } from "next/server";
import { connection } from "next/server";
import { getConversationWithMessages, deleteConversationForMember } from "@/lib/db/access";
import { z } from "zod";
import { apiErrorResponse, parseRequest, requireUserId } from "@/lib/http";
import { NotFoundError } from "@/lib/db/access";

const paramsSchema = z.object({ id: z.uuid() });
const querySchema = z.object({ organizationId: z.uuid() });

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  await connection();
  try {
    const userId = await requireUserId();
    const { id } = await context.params;
    const conversationId = parseRequest(paramsSchema, { id }).id;
    const params = Object.fromEntries(new URL(request.url).searchParams.entries());
    const query = parseRequest(querySchema, params);
    const conversation = await getConversationWithMessages(
      query.organizationId,
      userId,
      conversationId,
    );
    if (!conversation) {
      throw new NotFoundError("Conversation not found in this organization");
    }
    return NextResponse.json({ conversation });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  await connection();
  try {
    const userId = await requireUserId();
    const { id } = await context.params;
    const conversationId = parseRequest(paramsSchema, { id }).id;
    const params = Object.fromEntries(new URL(request.url).searchParams.entries());
    const query = parseRequest(querySchema, params);
    await deleteConversationForMember(query.organizationId, userId, conversationId);
    return NextResponse.json({ success: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
