export interface DocumentRecord {
  id: string;
  knowledgeBaseId: string;
  uploadedBy: string;
  name: string;
  originalFilename: string;
  mimeType: string;
  fileSize: bigint;
  status: string;
  errorMessage: string | null;
  jobId: string | null;
  failureReason: string | null;
  retryCount: number;
  attemptCount: number;
  durationMs: number | null;
  totalChunks: number;
  indexedChunks: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface DocumentDto {
  id: string;
  knowledgeBaseId: string;
  uploadedBy: string;
  name: string;
  originalFilename: string;
  mimeType: string;
  fileSize: number;
  status: string;
  errorMessage: string | null;
  jobId: string | null;
  failureReason: string | null;
  retryCount: number;
  attemptCount: number;
  durationMs: number | null;
  totalChunks: number;
  indexedChunks: number;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentStatusRecord {
  id: string;
  status: string;
  jobId: string | null;
  contentHash: string | null;
  processingStartedAt: Date | null;
  processingCompletedAt: Date | null;
  retryCount: number;
  attemptCount: number;
  failureReason: string | null;
  totalChunks: number;
  indexedChunks: number;
  durationMs: number | null;
  updatedAt: Date;
}

export interface DocumentStatusDto {
  documentId: string;
  status: string;
  jobId: string | null;
  contentHash: string | null;
  processingStartedAt: string | null;
  processingCompletedAt: string | null;
  retryCount: number;
  attemptCount: number;
  failureReason: string | null;
  totalChunks: number;
  indexedChunks: number;
  durationMs: number | null;
  updatedAt: string;
}

export function toDocumentStatusDto(
  document: DocumentStatusRecord,
): DocumentStatusDto {
  return {
    documentId: document.id,
    status: document.status,
    jobId: document.jobId,
    contentHash: document.contentHash,
    processingStartedAt: document.processingStartedAt?.toISOString() ?? null,
    processingCompletedAt: document.processingCompletedAt?.toISOString() ?? null,
    retryCount: document.retryCount,
    attemptCount: document.attemptCount,
    failureReason: document.failureReason,
    totalChunks: document.totalChunks,
    indexedChunks: document.indexedChunks,
    durationMs: document.durationMs,
    updatedAt: document.updatedAt.toISOString(),
  };
}

export function toDocumentDto(document: DocumentRecord): DocumentDto {
  return {
    id: document.id,
    knowledgeBaseId: document.knowledgeBaseId,
    uploadedBy: document.uploadedBy,
    name: document.name,
    originalFilename: document.originalFilename,
    mimeType: document.mimeType,
    fileSize: Number(document.fileSize),
    status: document.status,
    errorMessage: document.errorMessage,
    jobId: document.jobId,
    failureReason: document.failureReason,
    retryCount: document.retryCount,
    attemptCount: document.attemptCount,
    durationMs: document.durationMs,
    totalChunks: document.totalChunks,
    indexedChunks: document.indexedChunks,
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
  };
}
