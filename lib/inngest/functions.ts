import { cron } from "inngest";
import { resolveIngestionConfig } from "@/lib/ingestion/config";
import { RetryableIngestionError } from "@/lib/ingestion/errors";
import { recoverIngestionWork } from "@/lib/ingestion/recovery";
import { processDocumentIngestion } from "@/lib/ingestion/service";
import {
  documentIngestEvent,
  inngest,
  inngestIngestionSender,
} from "@/lib/inngest/client";

const config = resolveIngestionConfig();

type RetryCount = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;
type TimeString =
  | `${number}s`
  | `${number}m`
  | `${number}h`
  | `${number}w`;

const retries = Math.min(
  Math.max(0, config.NEXO_INGESTION_MAX_ATTEMPTS - 1),
  10,
) as RetryCount;

export const documentIngestionFunction = inngest.createFunction(
  {
    id: "document-ingestion",
    name: "Document ingestion",
    retries,
    concurrency: {
      limit: config.NEXO_INGESTION_CONCURRENCY,
      key: "event.data.knowledgeBaseId",
    },
    timeouts: {
      start: "5m",
      finish: config.NEXO_INGESTION_TIMEOUT as TimeString,
    },
    triggers: [documentIngestEvent],
  },
  async ({ event, attempt }) => {
    const result = await processDocumentIngestion(event.data.documentId, {
      attempt,
      force: event.data.force,
    });

    if (result.outcome === "retry_scheduled") {
      throw new RetryableIngestionError(
        result.failure ?? {
          code: "RETRY_SCHEDULED",
          message: "Ingestion will be retried",
          retryable: true,
        },
      );
    }

    return result;
  },
);

export const ingestionRecoveryFunction = inngest.createFunction(
  {
    id: "ingestion-recovery",
    name: "Ingestion recovery",
    retries: 2,
    concurrency: 1,
    timeouts: { start: "5m", finish: "5m" },
    triggers: [cron("*/2 * * * *")],
  },
  async () => await recoverIngestionWork(inngestIngestionSender),
);

export const ingestionFunctions = [
  documentIngestionFunction,
  ingestionRecoveryFunction,
];
