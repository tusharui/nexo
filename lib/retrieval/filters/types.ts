export interface RetrievalFilterInput {
  documentId?: string;
  documentIds?: string[];
  filename?: string;
  mimeType?: string;
  fileExtension?: string;
  uploadedAfter?: string;
  uploadedBefore?: string;
  tags?: string[];
  categories?: string[];
  sourceType?: string;
}

export interface ResolvedRetrievalFilters extends RetrievalFilterInput {
  organizationId: string;
  knowledgeBaseId: string;
}
