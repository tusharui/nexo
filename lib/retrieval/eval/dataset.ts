export type EvalIntent = "semantic" | "keyword" | "error" | "acronym" | "product" | "phrase";

export interface EvalCase {
  query: string;
  intent: EvalIntent;
  /** Text fragments used to resolve ground-truth chunk IDs from Neon. */
  markers: string[];
}

/**
 * Small, realistic NEXO evaluation set. Ground truth is resolved from chunk
 * text at run time, so it must be reviewed against the corpus before results
 * are used to make a retrieval decision.
 */
export const evaluationDataset: EvalCase[] = [
  {
    query: "How does NEXO keep documents from different teams separate?",
    intent: "semantic",
    markers: ["organizationId", "knowledgeBaseId"],
  },
  {
    query: "Which endpoint uploads a document to blob storage?",
    intent: "keyword",
    markers: ["/api/blob/upload"],
  },
  {
    query: "What does ERR_QDRANT_TIMEOUT mean?",
    intent: "error",
    markers: ["ERR_QDRANT_TIMEOUT"],
  },
  {
    query: "What does RRF stand for and how is it computed?",
    intent: "acronym",
    markers: ["Reciprocal Rank Fusion"],
  },
  {
    query: "Which embedding model does Recallix use for chunks?",
    intent: "product",
    markers: ["gemini-embedding-001"],
  },
  {
    query: "How do I delete a document from the Qdrant index?",
    intent: "keyword",
    markers: ["deleteDocumentIndex"],
  },
  {
    query: "What is the name of the Qdrant collection?",
    intent: "product",
    markers: ["recallix_chunks"],
  },
  {
    query: "Where are source citations persisted?",
    intent: "semantic",
    markers: ["Citation"],
  },
  {
    query: 'Find the passage about "websearch_to_tsquery".',
    intent: "phrase",
    markers: ["websearch_to_tsquery"],
  },
  {
    query: 'Search for the exact phrase "Reciprocal Rank Fusion"',
    intent: "phrase",
    markers: ["Reciprocal Rank Fusion"],
  },
];
