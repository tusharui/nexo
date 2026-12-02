import { connection, NextResponse } from "next/server";
import { getDocument } from "@/lib/db/access";
import { deleteDocument } from "@/lib/documents/service";
import { toDocumentDto } from "@/lib/documents/dto";
import {
  documentIdParamSchema,
  organizationQuerySchema,
} from "@/lib/documents/schema";
import {
  apiErrorResponse,
  parseRequest,
  requireUserId,
} from "@/lib/http";
import { NotFoundError } from "@/lib/db/access";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  await connection();
  try {
    const userId = await requireUserId();
    const { id } = await context.params;
    const documentId = parseRequest(documentIdParamSchema, id);
    const params = Object.fromEntries(new URL(request.url).searchParams.entries());
    const query = parseRequest(organizationQuerySchema, params);
    const document = await getDocument(query.organizationId, userId, documentId);
    if (!document) {
      throw new NotFoundError("Document not found in this organization");
    }
    return NextResponse.json({ document: toDocumentDto(document) });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  try {
    const userId = await requireUserId();
    const { id } = await context.params;
    const documentId = parseRequest(documentIdParamSchema, id);
    const params = Object.fromEntries(new URL(request.url).searchParams.entries());
    const query = parseRequest(organizationQuerySchema, params);
    await deleteDocument(query.organizationId, userId, documentId);
    return NextResponse.json({ success: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
