import { NextResponse } from "next/server";
import { getDocumentProcessingStatus } from "@/lib/ingestion/api";
import {
  documentIdParamSchema,
  organizationQuerySchema,
} from "@/lib/documents/schema";
import { apiErrorResponse, parseRequest, requireUserId } from "@/lib/http";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  try {
    const userId = await requireUserId();
    const { id } = await context.params;
    const documentId = parseRequest(documentIdParamSchema, id);
    const params = Object.fromEntries(new URL(request.url).searchParams.entries());
    const query = parseRequest(organizationQuerySchema, params);
    const result = await getDocumentProcessingStatus(
      {
        organizationId: query.organizationId,
        documentId,
        userId,
      },
      true,
    );
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
