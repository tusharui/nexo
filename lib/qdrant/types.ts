

export interface QdrantConfig {
  url: string;
  apiKey: string;
  collectionName: string;
  vectorSize: number;
  batchSize: number;
  maxRetries: number;
  retryDelayMs: number;
  timeoutMs: number;
}

export interface QdrantPayload {
  organizationId: string;
  knowledgeBaseId: string;
  documentId: string;
  chunkId: string;
  chunkIndex: number;
  filename: string;
  pageNumber?: number;
  sectionHeading?: string;
  contentHash: string;
  startChar?: number;
  endChar?: number;
  characterCount?: number;
}

export interface QdrantPoint {
  id: string;
  vector: number[];
  payload: QdrantPayload;
}

export interface QdrantIndexResult {
  pointId: string;
  chunkId: string;
}

export interface QdrantGateway {
  getCollection(collectionName: string): Promise<unknown>;
  createCollection(
    collectionName: string,
    body: unknown,
    params?: { wait?: boolean; timeout?: number },
  ): Promise<unknown>;
  createPayloadIndex(collectionName: string, body: unknown): Promise<unknown>;
  upsert(collectionName: string, body: unknown): Promise<unknown>;
  delete(collectionName: string, body: unknown): Promise<unknown>;
  retrieve(
    collectionName: string,
    body: unknown,
  ): Promise<Array<{ id: string | number; vector?: number[] | Record<string, number[]> }>>;
  query?(
    collectionName: string,
    body: unknown,
  ): Promise<{ points: Array<{ id: string | number; score: number; payload?: Record<string, unknown> | null }> }>;
  scroll(
    collectionName: string,
    body: unknown,
  ): Promise<{ points: Array<{ id: string | number }>; next_page_offset?: string | number | null }>;
}

export interface QdrantLookupDocument {
  id: string;
  organizationId: string;
  knowledgeBaseId: string;
  filename: string;
  uploadedBy: string;
  status: string;
  chunks: Array<{
    id: string;
    chunkIndex: number;
    content: string;
    pageNumber: number | null;
    metadata: unknown;
    embedding: {
      model: string;
      dimensions: number;
      status: string;
      contentHash: string | null;
    } | null;
  }>;
}
