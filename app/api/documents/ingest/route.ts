import { NextResponse } from "next/server";
import { z } from "zod";
import { requestDocumentIngestion } from "@/lib/ingestion/api";
import { apiErrorResponse, parseRequest, requireUserId } from "@/lib/http";

const requestSchema = z.object({
  organizationId: z.uuid(),
  documentId: z.uuid(),
});

export async function POST(request: Request) {
  try {
    const userId = await requireUserId();
    const body = parseRequest(requestSchema, await request.json());
    const result = await requestDocumentIngestion({
      organizationId: body.organizationId,
      documentId: body.documentId,
      userId,
    });
    return NextResponse.json(result, { status: 202 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
