import { connection, NextResponse } from "next/server";
import { listDocuments } from "@/lib/db/access";
import { documentsQuerySchema } from "@/lib/documents/schema";
import { toDocumentDto } from "@/lib/documents/dto";
import { apiErrorResponse, parseRequest, requireUserId } from "@/lib/http";

export async function GET(request: Request) {
  await connection();
  try {
    const userId = await requireUserId();
    const params = Object.fromEntries(new URL(request.url).searchParams.entries());
    const query = parseRequest(documentsQuerySchema, params);
    const documents = await listDocuments(
      query.organizationId,
      userId,
      query.knowledgeBaseId,
    );
    return NextResponse.json({ documents: documents.map(toDocumentDto) });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
