import { z } from "zod";

const boundedInt = (fallback: number, min: number, max: number) =>
  z.coerce.number().int().min(min).max(max).default(fallback);

const schema = z.object({
  NEXO_INGESTION_MAX_ATTEMPTS: boundedInt(5, 1, 10),
  NEXO_INGESTION_BASE_DELAY_MS: boundedInt(1000, 10, 60_000),
  NEXO_INGESTION_MAX_DELAY_MS: boundedInt(30_000, 100, 300_000),
  NEXO_INGESTION_STAGE_RETRIES: boundedInt(2, 0, 6),
  NEXO_INGESTION_STAGE_BASE_DELAY_MS: boundedInt(250, 10, 30_000),
  NEXO_INGESTION_CONCURRENCY: boundedInt(2, 1, 10),
  NEXO_INGESTION_OUTBOX_BATCH: boundedInt(20, 1, 100),
  NEXO_INGESTION_STALE_MS: boundedInt(900_000, 10_000, 86_400_000),
  NEXO_INGESTION_TIMEOUT: z
    .string()
    .trim()
    .regex(/^\d+(ms|s|m|h)$/)
    .default("15m"),
});

export type IngestionConfig = z.infer<typeof schema>;

export function resolveIngestionConfig(): IngestionConfig {
  return schema.parse(process.env);
}
