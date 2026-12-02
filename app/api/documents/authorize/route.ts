import { NextResponse } from "next/server";
import { authorizeUpload } from "@/lib/documents/service";
import { uploadAuthorizeSchema } from "@/lib/documents/schema";
import { apiErrorResponse, parseRequest, requireUserId } from "@/lib/http";

export async function POST(request: Request) {
  try {
    const userId = await requireUserId();
    const body = parseRequest(uploadAuthorizeSchema, await request.json());
    const result = await authorizeUpload({
      organizationId: body.organizationId,
      knowledgeBaseId: body.knowledgeBaseId,
      userId,
      file: {
        filename: body.filename,
        mimeType: body.mimeType,
        size: body.size,
      },
    });
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
