import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  attachBlobUrlToDocument,
  createDocument,
  deleteDocumentForMember,
  getDocument,
  markDocumentCleanupFailed,
  NotFoundError,
} from "@/lib/db/access";
import {
  claimDocumentForDeletion,
  failDocumentDeletion,
} from "@/lib/documents/deletion";
import { deleteDocumentIndex } from "@/lib/qdrant/service";
import { enforceRateLimit } from "@/lib/rate-limit";
import type { DocumentCreateInput } from "@/lib/validation";
import { vercelBlobGateway, type BlobGateway } from "@/lib/documents/blob";
import {
  buildStorageKey,
  validateUploadFile,
  type UploadFileInput,
} from "@/lib/documents/file-validation";
import { buildJobId } from "@/lib/ingestion/ids";
import { queueDocumentIngestion } from "@/lib/ingestion/outbox";
import { getIngestionDocument } from "@/lib/ingestion/persistence";

export class DocumentCleanupError extends Error {
  readonly status = 409;

  constructor(message: string) {
    super(message);
    this.name = "DocumentCleanupError";
  }
}

export function safeErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message.slice(0, 300);
  }
  return "Unknown error";
}

export interface AuthorizeUploadParams {
  organizationId: string;
  knowledgeBaseId: string;
  userId: string;
  file: UploadFileInput;
}

export interface UploadAuthorizationDeps {
  createDocument: (
    organizationId: string,
    userId: string,
    input: DocumentCreateInput,
  ) => Promise<{ id: string; storageKey: string }>;
  rateLimiter: (userId: string) => void;
}

const defaultUploadDeps: UploadAuthorizationDeps = {
  createDocument,
  rateLimiter: (userId) => enforceRateLimit(userId, 10, 60_000),
};

export async function authorizeUpload(
  params: AuthorizeUploadParams,
  deps: UploadAuthorizationDeps = defaultUploadDeps,
) {
  const file = validateUploadFile(params.file);
  deps.rateLimiter(params.userId);

  const documentId = randomUUID();
  const storageKey = buildStorageKey({
    organizationId: params.organizationId,
    knowledgeBaseId: params.knowledgeBaseId,
    documentId,
    extension: file.extension,
  });

  const document = await deps.createDocument(
    params.organizationId,
    params.userId,
    {
      id: documentId,
      knowledgeBaseId: params.knowledgeBaseId,
      name: file.originalFilename,
      originalFilename: file.originalFilename,
      mimeType: file.mimeType,
      fileSize: file.size,
      storageKey,
      status: "UPLOADED",
      jobId: buildJobId(documentId),
    },
  );

  return {
    documentId: document.id,
    pathname: document.storageKey,
    mimeType: file.mimeType,
    maxBytes: file.size,
  };
}

interface DeletableDocument {
  id: string;
  storageKey: string;
}

export interface DocumentDeletionDeps {
  getDocument: (
    organizationId: string,
    userId: string,
    documentId: string,
  ) => Promise<DeletableDocument | null>;
  claimDeletion?: (
    organizationId: string,
    userId: string,
    documentId: string,
  ) => Promise<{
    outcome: "claimed" | "already_deleted" | "in_progress" | "not_found" | "not_authorized";
    documentId: string;
    storageKey?: string;
  }>;
  deleteRecord: (
    organizationId: string,
    userId: string,
    documentId: string,
  ) => Promise<void>;
  markCleanupFailed?: (
    organizationId: string,
    userId: string,
    documentId: string,
    reason: string,
  ) => Promise<void>;
  markDeletionFailed?: (documentId: string, reason: string) => Promise<void>;
  deleteIndex?: (organizationId: string, documentId: string) => Promise<{ deleted: boolean }>;
  blob: Pick<BlobGateway, "delete">;
}

const defaultDeletionDeps: DocumentDeletionDeps = {
  getDocument: async (organizationId, userId, documentId) =>
    await getDocument(organizationId, userId, documentId),
  claimDeletion: async (organizationId, userId, documentId) =>
    await claimDocumentForDeletion(organizationId, userId, documentId),
  deleteRecord: async (organizationId, userId, documentId) => {
    await deleteDocumentForMember(organizationId, userId, documentId);
  },
  markCleanupFailed: markDocumentCleanupFailed,
  markDeletionFailed: async (documentId, reason) => {
    await failDocumentDeletion(documentId, reason);
  },
  deleteIndex: async (organizationId, documentId) => {
    return deleteDocumentIndex(documentId, organizationId);
  },
  blob: vercelBlobGateway,
};

export async function deleteDocument(
  organizationId: string,
  userId: string,
  documentId: string,
  deps: DocumentDeletionDeps = defaultDeletionDeps,
): Promise<void> {
  const document = await deps.getDocument(organizationId, userId, documentId);
  if (!document) {
    throw new NotFoundError("Document not found in this organization");
  }

  const claim = deps.claimDeletion
    ? await deps.claimDeletion(organizationId, userId, documentId)
    : { outcome: "claimed" as const, documentId, storageKey: document.storageKey };

  if (claim.outcome === "already_deleted") {
    return;
  }
  if (claim.outcome === "in_progress") {
    throw new DocumentCleanupError("Document deletion is already in progress");
  }
  if (claim.outcome === "not_found" || claim.outcome === "not_authorized") {
    throw new NotFoundError("Document not found in this organization");
  }

  const storageKey = claim.storageKey ?? document.storageKey;

  async function markFailed(reason: string) {
    if (deps.markDeletionFailed) {
      await deps.markDeletionFailed(documentId, reason).catch(() => undefined);
    } else {
      await failDocumentDeletion(documentId, reason).catch(() => undefined);
    }
  }

  try {
    if (deps.deleteIndex) {
      await deps.deleteIndex(organizationId, documentId);
    }
  } catch (error) {
    const reason = `Qdrant deletion failed: ${safeErrorMessage(error)}`;
    await markFailed(reason);
    throw new DocumentCleanupError(reason);
  }

  try {
    await deps.blob.delete(storageKey);
  } catch (error) {
    const reason = `Blob deletion failed: ${safeErrorMessage(error)}`;
    await markFailed(reason);
    throw new DocumentCleanupError(reason);
  }

  try {
    await deps.deleteRecord(organizationId, userId, documentId);
  } catch (error) {
    const reason = `Database deletion failed after storage cleanup: ${safeErrorMessage(error)}`;
    await markFailed(reason);
    throw error;
  }
}

const uploadCompletedSchema = z.object({
  documentId: z.uuid(),
});

export async function attachUploadedBlob(
  tokenPayload: string | null | undefined,
  storageUrl: string,
  uploadedSize?: number,
): Promise<void> {
  if (!tokenPayload) return;

  let parsed: unknown;
  try {
    parsed = JSON.parse(tokenPayload);
  } catch {
    return;
  }

  const result = uploadCompletedSchema.safeParse(parsed);
  if (!result.success) return;

  await attachBlobUrlToDocument(result.data.documentId, storageUrl, uploadedSize);

  const document = await getIngestionDocument(result.data.documentId);
  if (
    !document ||
    !document.storageUrl ||
    (document.status !== "UPLOADED" && document.status !== "PENDING")
  ) {
    return;
  }
  await queueDocumentIngestion({
    documentId: document.id,
    organizationId: document.organizationId,
    knowledgeBaseId: document.knowledgeBaseId,
    userId: document.uploadedBy,
    contentHash: document.contentHash,
  });
}
