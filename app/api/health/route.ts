import { NextResponse } from "next/server";
import { checkHealth } from "@/lib/observability/health";
import { apiErrorResponse } from "@/lib/http";

export async function GET() {
  try {
    const report = await checkHealth();
    return NextResponse.json(report, {
      status: report.status === "ok" ? 200 : 503,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
