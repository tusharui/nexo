export type EmbeddingTaskType = "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY";

export interface EmbeddingConfig {
  model: string;
  dimensions: number;
  batchSize: number;
  concurrency: number;
  maxRetries: number;
  retryDelayMs: number;
}

export interface EmbeddingResult {
  index: number;
  vector: number[];
  status: "SUCCESS" | "FAILED";
  error?: string;
}

export interface ChunkEmbeddingResult {
  chunkId: string;
  model: string;
  dimensions: number;
  vector: number[];
  status: "SUCCESS" | "FAILED";
  error?: string;
}

export interface EmbeddingClient {
  embedTexts(params: {
    texts: string[];
    taskType: EmbeddingTaskType;
    config?: Partial<EmbeddingConfig>;
  }): Promise<EmbeddingResult[]>;
}

export interface EmbeddingTarget {
  id: string;
  organizationId: string;
  uploadedBy: string;
  status: string;
  chunks: Array<{
    id: string;
    content: string;
    embedding: {
      model: string;
      dimensions: number;
      status: string;
      contentHash: string | null;
    } | null;
  }>;
}
