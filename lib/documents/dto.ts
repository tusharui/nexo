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
  totalChunks: number;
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
  totalChunks: number;
  createdAt: string;
  updatedAt: string;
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
    totalChunks: document.totalChunks,
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
  };
}
