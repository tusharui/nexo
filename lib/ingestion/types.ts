export interface IngestionDocument {
  id: string;
  jobId: string | null;
  organizationId: string;
  knowledgeBaseId: string;
  uploadedBy: string;
  status: string;
  storageKey: string;
  storageUrl: string | null;
  contentHash: string | null;
  attemptCount: number;
  retryCount: number;
  totalChunks: number;
  indexedChunks: number;
}

export interface StageFailure {
  code: string;
  message: string;
  retryable: boolean;
}

export interface StageResult {
  outcome: "completed" | "skipped" | "failed";
  reason?: string;
  error?: StageFailure;
  chunks?: number;
  vectors?: number;
}

export interface IngestionStages {
  extract: (documentId: string) => Promise<StageResult>;
  chunk: (documentId: string) => Promise<StageResult>;
  embed: (documentId: string) => Promise<StageResult>;
  index: (documentId: string) => Promise<StageResult>;
}

export interface ProcessingEventInput {
  documentId: string;
  jobId: string | null;
  stage: string;
  status: string;
  attempt: number;
  message?: string | null;
  chunkCount?: number | null;
  vectorCount?: number | null;
  durationMs?: number | null;
}

export type IngestionOutcome =
  | "completed"
  | "skipped"
  | "cancelled"
  | "failed"
  | "retry_scheduled"
  | "not_found";

export interface IngestionResult {
  outcome: IngestionOutcome;
  documentId: string;
  jobId: string | null;
  attempt: number;
  failure?: StageFailure;
  chunks?: number;
  vectors?: number;
  durationMs?: number;
}

export interface IngestionRunOptions {
  attempt?: number;
  force?: boolean;
  maxAttempts?: number;
}
