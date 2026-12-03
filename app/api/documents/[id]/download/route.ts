import { connection } from "next/server";
import { getOwnedDocument, NotFoundError } from "@/lib/db/access";
import { vercelBlobGateway } from "@/lib/documents/blob";
import {
  documentIdParamSchema,
  organizationQuerySchema,
} from "@/lib/documents/schema";
import { apiErrorResponse, parseRequest, requireUserId } from "@/lib/http";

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
    const document = await getOwnedDocument(query.organizationId, userId, documentId);
    if (!document) {
      throw new NotFoundError("Document not found in this organization");
    }

    const blob = await vercelBlobGateway.read(document.storageKey);
    const headers = new Headers();
    headers.set("Content-Type", blob.contentType);
    headers.set("Content-Length", String(blob.size));
    headers.set(
      "Content-Disposition",
      `attachment; filename*=UTF-8''${encodeURIComponent(document.name)}`,
    );
    return new Response(blob.stream, { headers });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
