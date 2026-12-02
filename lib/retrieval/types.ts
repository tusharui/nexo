

export interface RetrievalConfig {
  topK: number;
  maxTopK: number;
  scoreThreshold?: number;
  maxQueryLength: number;
}

export interface RetrievalFilters {
  documentId?: string;
}

export interface RetrievedChunk {
  chunkId: string;
  documentId: string;
  documentName: string;
  content: string;
  score: number;
  metadata: {
    chunkIndex: number;
    pageNumber?: number;
    sectionHeading?: string;
    startChar?: number;
    endChar?: number;
    characterCount?: number;
  };
}

export interface RetrievalResult {
  results: RetrievedChunk[];
}

export interface RetrievalQueryInput {
  userId: string;
  query: string;
  knowledgeBaseId: string;
  filters?: RetrievalFilters;
  config?: Partial<RetrievalConfig>;
}
