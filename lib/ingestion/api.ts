import { getOwnedDocument } from "@/lib/db/access";
import { toDocumentStatusDto } from "@/lib/documents/dto";
import { resolveIngestionConfig } from "@/lib/ingestion/config";
import { buildJobId } from "@/lib/ingestion/ids";
import { isDeletionStatus } from "@/lib/ingestion/lifecycle";
import { HttpError } from "@/lib/http";
import {
  ingestEventData,
  publishDocumentIngestionEvent,
  queueDocumentIngestion,
  type IngestionEventSender,
} from "@/lib/ingestion/outbox";
import { listProcessingEvents } from "@/lib/ingestion/persistence";
import { inngestIngestionSender } from "@/lib/inngest/client";

export interface IngestionRequest {
  organizationId: string;
  userId: string;
  documentId: string;
  force?: boolean;
}

export interface IngestionRequestResult {
  documentId: string;
  status: "QUEUED";
  jobId: string;
  eventId: string;
  published: boolean;
}

type DocumentLoader = typeof getOwnedDocument;

async function request(
  input: IngestionRequest,
  sender: IngestionEventSender,
  loadDocument: DocumentLoader,
  queue: typeof queueDocumentIngestion,
  publish: typeof publishDocumentIngestionEvent,
): Promise<IngestionRequestResult> {
  const document = await loadDocument(
    input.organizationId,
    input.userId,
    input.documentId,
  );
  if (!document) {
    throw new HttpError("Document not found in this organization", 404, "NOT_FOUND");
  }
  if (isDeletionStatus(document.status)) {
    throw new HttpError("Document is being deleted", 409, "CONFLICT");
  }

  const config = resolveIngestionConfig();
  if (
    document.status === "FAILED" &&
    document.retryCount >= config.NEXO_INGESTION_MAX_ATTEMPTS &&
    !input.force
  ) {
    throw new HttpError("Automatic retry limit reached", 409, "RETRY_LIMIT");
  }

  const data = ingestEventData({
    documentId: document.id,
    organizationId: input.organizationId,
    knowledgeBaseId: document.knowledgeBaseId,
    userId: document.uploadedBy,
    contentHash: document.contentHash,
    force: input.force ?? false,
  });

  const queued = await queue(data);
  if (!queued.queued) {
    throw new HttpError("Document could not be queued", 409, "CONFLICT");
  }

  let published = false;
  try {
    const result = await publish(document.id, sender);
    published = result.published > 0;
  } catch {
    published = false;
  }

  return {
    documentId: document.id,
    status: "QUEUED",
    jobId: document.jobId ?? buildJobId(document.id),
    eventId: queued.eventId,
    published,
  };
}

export async function requestDocumentIngestion(
  input: IngestionRequest,
  sender: IngestionEventSender = inngestIngestionSender,
  loadDocument: DocumentLoader = getOwnedDocument,
  queue: typeof queueDocumentIngestion = queueDocumentIngestion,
  publish: typeof publishDocumentIngestionEvent = publishDocumentIngestionEvent,
): Promise<IngestionRequestResult> {
  return request(input, sender, loadDocument, queue, publish);
}

export async function retryDocumentIngestion(
  input: IngestionRequest,
  sender: IngestionEventSender = inngestIngestionSender,
  loadDocument: DocumentLoader = getOwnedDocument,
  queue: typeof queueDocumentIngestion = queueDocumentIngestion,
  publish: typeof publishDocumentIngestionEvent = publishDocumentIngestionEvent,
): Promise<IngestionRequestResult> {
  return request(
    { ...input, force: input.force ?? true },
    sender,
    loadDocument,
    queue,
    publish,
  );
}

export async function getDocumentProcessingStatus(
  input: Omit<IngestionRequest, "force">,
  includeHistory = false,
  loadDocument: DocumentLoader = getOwnedDocument,
) {
  const document = await loadDocument(
    input.organizationId,
    input.userId,
    input.documentId,
  );
  if (!document) {
    throw new HttpError("Document not found in this organization", 404, "NOT_FOUND");
  }
  return {
    document: toDocumentStatusDto(document),
    ...(includeHistory
      ? { history: await listProcessingEvents(document.id) }
      : {}),
  };
}
