import { after, NextResponse } from "next/server";
import { z } from "zod";
import { requestDocumentIngestion } from "@/lib/ingestion/api";
import { processDocumentIngestion } from "@/lib/ingestion/service";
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

    // Fallback: process the document in this request if no Inngest worker picks
    // up the event. The service claims attempts, so a worker that starts first
    // makes this call a harmless no-op.
    after(async () => {
      try {
        await processDocumentIngestion(body.documentId);
      } catch (error) {
        console.error("Direct ingestion fallback failed", error);
      }
    });

    return NextResponse.json(result, { status: 202 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
