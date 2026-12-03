import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { NextResponse } from "next/server";
import { getUploadAuthorization } from "@/lib/db/access";
import { attachUploadedBlob } from "@/lib/documents/service";
import { blobClientPayloadSchema } from "@/lib/documents/schema";
import { HttpError, apiErrorResponse, parseRequest, requireUserId } from "@/lib/http";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as HandleUploadBody;
    const callbackUrl = process.env.VERCEL_BLOB_CALLBACK_URL;

    const response = await handleUpload({
      body,
      request,
      token: process.env.BLOB_READ_WRITE_TOKEN,
      onBeforeGenerateToken: async (pathname, clientPayload) => {
        const userId = await requireUserId();
        let payload: unknown;
        try {
          payload = JSON.parse(clientPayload ?? "{}");
        } catch {
          throw new HttpError("Invalid upload payload", 400, "VALIDATION_ERROR");
        }

        const { documentId } = parseRequest(blobClientPayloadSchema, payload);
        const document = await getUploadAuthorization(userId, documentId);

        if (document.storageKey !== pathname) {
          throw new HttpError("Storage path mismatch", 403, "FORBIDDEN");
        }
        if (document.status !== "PENDING" && document.status !== "UPLOADED") {
          throw new HttpError("Upload already finalized", 409, "CONFLICT");
        }

        return {
          allowedContentTypes: [document.mimeType],
          maximumSizeInBytes: Number(document.fileSize),
          addRandomSuffix: false,
          tokenPayload: JSON.stringify({ documentId }),
          ...(callbackUrl ? { callbackUrl } : {}),
        };
      },
      onUploadCompleted: async ({ blob, tokenPayload }) => {
        await attachUploadedBlob(tokenPayload, blob.url);
      },
    });

    return NextResponse.json(response);
  } catch (error) {
    return apiErrorResponse(error);
  }
}
