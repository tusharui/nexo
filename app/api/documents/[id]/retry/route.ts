import { after, NextResponse } from "next/server";
import { retryDocumentIngestion } from "@/lib/ingestion/api";
import { processDocumentIngestion } from "@/lib/ingestion/service";
import {
  documentIdParamSchema,
  organizationQuerySchema,
} from "@/lib/documents/schema";
import { apiErrorResponse, parseRequest, requireUserId } from "@/lib/http";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: Request, context: RouteContext) {
  try {
    const userId = await requireUserId();
    const { id } = await context.params;
    const documentId = parseRequest(documentIdParamSchema, id);
    const params = Object.fromEntries(new URL(request.url).searchParams.entries());
    const query = parseRequest(organizationQuerySchema, params);
    const result = await retryDocumentIngestion({
      organizationId: query.organizationId,
      documentId,
      userId,
    });

    after(async () => {
      try {
        await processDocumentIngestion(documentId, { force: true });
      } catch (error) {
        console.error("Direct ingestion retry failed", error);
      }
    });

    return NextResponse.json(result, { status: 202 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
