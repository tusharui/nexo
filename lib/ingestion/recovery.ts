import { resolveIngestionConfig } from "@/lib/ingestion/config";
import {
  ingestEventData,
  publishPendingIngestionEvents,
  queueDocumentIngestion,
  type IngestionEventSender,
  type PublishResult,
} from "@/lib/ingestion/outbox";
import {
  findStaleIngestionDocuments,
  findUnqueuedDocuments,
  requeueStaleDocument,
} from "@/lib/ingestion/persistence";

export interface RecoveryResult {
  requeued: number;
  enqueued: number;
  published: PublishResult;
}

function buildEventData(document: {
  id: string;
  organizationId: string;
  knowledgeBaseId: string;
  uploadedBy: string;
  contentHash: string | null;
}) {
  return ingestEventData({
    documentId: document.id,
    organizationId: document.organizationId,
    knowledgeBaseId: document.knowledgeBaseId,
    userId: document.uploadedBy,
    contentHash: document.contentHash,
  });
}

export interface RecoveryDeps {
  findStale: typeof findStaleIngestionDocuments;
  findUnqueued: typeof findUnqueuedDocuments;
  requeue: typeof requeueStaleDocument;
  queue: typeof queueDocumentIngestion;
  publish: typeof publishPendingIngestionEvents;
  config: ReturnType<typeof resolveIngestionConfig>;
}

const defaultRecoveryDeps: RecoveryDeps = {
  findStale: findStaleIngestionDocuments,
  findUnqueued: findUnqueuedDocuments,
  requeue: requeueStaleDocument,
  queue: queueDocumentIngestion,
  publish: publishPendingIngestionEvents,
  config: resolveIngestionConfig(),
};

export async function recoverIngestionWork(
  sender: IngestionEventSender,
  overrides: Partial<RecoveryDeps> = {},
): Promise<RecoveryResult> {
  const deps: RecoveryDeps = { ...defaultRecoveryDeps, ...overrides };
  const config = deps.config;
  const stale = await deps.findStale(
    config.NEXO_INGESTION_STALE_MS,
    config.NEXO_INGESTION_OUTBOX_BATCH,
  );
  let requeued = 0;
  for (const document of stale) {
    const reset = await deps.requeue(document.id, document.attemptCount);
    if (!reset) continue;
    requeued += 1;
    await deps.queue(buildEventData(document));
  }

  const unqueued = await deps.findUnqueued(config.NEXO_INGESTION_OUTBOX_BATCH);
  let enqueued = 0;
  for (const document of unqueued) {
    const result = await deps.queue(buildEventData(document));
    if (result.queued) enqueued += 1;
  }

  const published = await deps.publish(
    sender,
    config.NEXO_INGESTION_OUTBOX_BATCH,
  );
  return { requeued, enqueued, published };
}
