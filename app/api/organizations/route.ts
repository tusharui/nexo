import { connection, NextResponse } from "next/server";
import { listUserOrganizations } from "@/lib/db/access";
import { apiErrorResponse, requireUserId } from "@/lib/http";

export async function GET() {
  await connection();
  try {
    const userId = await requireUserId();
    const organizations = await listUserOrganizations(userId);
    return NextResponse.json({ organizations });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
