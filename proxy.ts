import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";
import { consumeRateLimit, resolveRateLimitConfig } from "@/lib/rate-limit";

const clerkHandler = clerkMiddleware();

function isExpensivePath(path: string): boolean {
  if (path === "/api/query" || path === "/api/documents/authorize") return true;
  return path.startsWith("/api/knowledge-bases/") && path.endsWith("/generate");
}

export default async function proxy(request: NextRequest, event: NextFetchEvent) {
  if (isExpensivePath(request.nextUrl.pathname)) {
    const config = resolveRateLimitConfig();
    const forwarded = request.headers.get("x-forwarded-for");
    const client = forwarded?.split(",")[0]?.trim() || "unknown";
    const result = consumeRateLimit(
      `edge:${client}:${request.nextUrl.pathname}`,
      config.NEXO_QUERY_RATE_LIMIT,
      config.NEXO_QUERY_RATE_WINDOW_MS,
    );
    if (!result.allowed) {
      return NextResponse.json(
        { error: { code: "RATE_LIMITED", message: "Too many requests. Please try again shortly." } },
        {
          status: 429,
          headers: { "Retry-After": String(Math.ceil(result.retryAfterMs / 1000)) },
        },
      );
    }
  }
  return clerkHandler(request, event);
}

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/__clerk/:path*",
    "/(api|trpc)(.*)",
  ],
};
