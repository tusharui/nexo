import { connection, NextResponse } from "next/server";
import {
  getMaxUploadSizeBytes,
  SUPPORTED_FILE_EXTENSIONS,
} from "@/lib/documents/file-validation";
import { apiErrorResponse, requireUserId } from "@/lib/http";

export async function GET() {
  await connection();
  try {
    await requireUserId();
    return NextResponse.json({
      maxUploadSizeBytes: getMaxUploadSizeBytes(),
      supportedExtensions: SUPPORTED_FILE_EXTENSIONS,
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
