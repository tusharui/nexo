import { connection, NextResponse } from "next/server";
import { ensurePersonalWorkspace } from "@/lib/db/access";
import { apiErrorResponse, requireUserId } from "@/lib/http";

export async function GET() {
  await connection();
  try {
    const userId = await requireUserId();
    const organizations = await ensurePersonalWorkspace(userId);
    return NextResponse.json({ organizations });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
