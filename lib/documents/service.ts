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
import { enforceRateLimit } from "@/lib/rate-limit";
import type { DocumentCreateInput } from "@/lib/validation";
import { vercelBlobGateway, type BlobGateway } from "@/lib/documents/blob";
import {
  buildStorageKey,
  validateUploadFile,
  type UploadFileInput,
} from "@/lib/documents/file-validation";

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
      status: "PENDING",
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
  deleteRecord: (
    organizationId: string,
    userId: string,
    documentId: string,
  ) => Promise<void>;
  markCleanupFailed: (
    organizationId: string,
    userId: string,
    documentId: string,
    reason: string,
  ) => Promise<void>;
  blob: Pick<BlobGateway, "delete">;
}

const defaultDeletionDeps: DocumentDeletionDeps = {
  getDocument: async (organizationId, userId, documentId) =>
    await getDocument(organizationId, userId, documentId),
  deleteRecord: async (organizationId, userId, documentId) => {
    await deleteDocumentForMember(organizationId, userId, documentId);
  },
  markCleanupFailed: markDocumentCleanupFailed,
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

  try {
    await deps.blob.delete(document.storageKey);
  } catch (error) {
    const reason = `Blob deletion failed: ${safeErrorMessage(error)}`;
    await deps
      .markCleanupFailed(organizationId, userId, documentId, reason)
      .catch(() => undefined);
    throw new DocumentCleanupError(reason);
  }

  try {
    await deps.deleteRecord(organizationId, userId, documentId);
  } catch (error) {
    await deps
      .markCleanupFailed(
        organizationId,
        userId,
        documentId,
        `Database deletion failed after blob removal: ${safeErrorMessage(error)}`,
      )
      .catch(() => undefined);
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
}
