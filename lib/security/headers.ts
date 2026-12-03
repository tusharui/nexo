export interface HeaderEntry {
  key: string;
  value: string;
}

export function parseAllowedOrigins(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((origin) => origin.trim())
    .filter((origin) => /^https?:\/\/[^\s,]+$/.test(origin));
}

export function isAllowedOrigin(
  origin: string | null | undefined,
  allowedOrigins: string[],
): boolean {
  if (!origin) return false;
  return allowedOrigins.includes(origin);
}

export function buildSecurityHeaders(
  env: Record<string, string | undefined> = process.env,
): HeaderEntry[] {
  const headers: HeaderEntry[] = [
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    {
      key: "Permissions-Policy",
      value: "camera=(), microphone=(), geolocation=(), payment=()",
    },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
    { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  ];

  if (env.NODE_ENV === "production") {
    headers.push({
      key: "Strict-Transport-Security",
      value: "max-age=31536000; includeSubDomains",
    });
  }

  const origins = parseAllowedOrigins(env.NEXO_ALLOWED_ORIGINS);
  if (origins.length === 1 && origins[0]) {
    headers.push({ key: "Access-Control-Allow-Origin", value: origins[0] });
    headers.push({ key: "Vary", value: "Origin" });
  }

  return headers;
}
