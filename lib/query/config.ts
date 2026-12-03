import { z } from "zod";

const intWithDefault = (fallback: number, min: number, max: number) =>
  z.coerce.number().int().min(min).max(max).default(fallback);

const schema = z.object({
  NEXO_QUERY_CACHE_ENABLED: z
    .enum(["true", "false"])
    .default("true")
    .transform((value) => value === "true"),
  NEXO_QUERY_CACHE_TTL_MS: intWithDefault(120_000, 1_000, 3_600_000),
  NEXO_QUERY_CACHE_MAX_ENTRIES: intWithDefault(500, 1, 10_000),
  NEXO_QUERY_PROMPT_VERSION: z.string().trim().max(50).default(""),
  NEXO_QUERY_MAX_QUERY_LENGTH: intWithDefault(4000, 1, 20_000),
  NEXO_QUERY_METRICS_ENABLED: z
    .enum(["true", "false"])
    .default("true")
    .transform((value) => value === "true"),
});

export type QueryEngineConfig = z.infer<typeof schema>;

export function resolveQueryEngineConfig(): QueryEngineConfig {
  return schema.parse(process.env);
}
