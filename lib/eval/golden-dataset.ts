export type EvalCategory =
  | "simple"
  | "complex"
  | "multi_hop"
  | "multi_passage"
  | "ambiguous"
  | "follow_up"
  | "insufficient"
  | "numerical"
  | "comparison"
  | "irrelevant";

export interface GoldenCase {
  id: string;
  category: EvalCategory;
  question: string;
  expectedAnswer: string;
  answerKeywords: string[];
  relevantMarkers: string[];
  irrelevantMarkers?: string[];
  history?: Array<{ role: "user" | "assistant"; content: string }>;
  expectedCitationCount?: number;
  manualReview: true;
}

export const goldenDataset: GoldenCase[] = [
  {
    id: "g01",
    category: "simple",
    question: "What is the name of the Qdrant collection used by NEXO?",
    expectedAnswer: "NEXO uses the recallix_chunks Qdrant collection by default.",
    answerKeywords: ["recallix_chunks", "collection"],
    relevantMarkers: ["recallix_chunks"],
    manualReview: true,
  },
  {
    id: "g02",
    category: "simple",
    question: "Which embedding model generates document chunk vectors?",
    expectedAnswer: "Document chunks are embedded with gemini-embedding-001.",
    answerKeywords: ["gemini-embedding-001", "embedding"],
    relevantMarkers: ["gemini-embedding-001"],
    manualReview: true,
  },
  {
    id: "g03",
    category: "complex",
    question: "How does NEXO keep documents from different teams separate?",
    expectedAnswer:
      "NEXO filters by organizationId and knowledgeBaseId in both PostgreSQL and Qdrant.",
    answerKeywords: ["organizationId", "knowledgeBaseId", "filter"],
    relevantMarkers: ["organizationId", "knowledgeBaseId"],
    manualReview: true,
  },
  {
    id: "g04",
    category: "multi_hop",
    question: "What happens after an upload callback if a document is still PENDING?",
    expectedAnswer:
      "The blob URL is attached, the outbox event is queued and the Inngest worker ingests the document.",
    answerKeywords: ["blob", "outbox", "ingest"],
    relevantMarkers: ["attachUploadedBlob", "queueDocumentIngestion"],
    manualReview: true,
  },
  {
    id: "g05",
    category: "multi_passage",
    question: "How are retrieval results fused and then narrowed before generation?",
    expectedAnswer:
      "Reciprocal Rank Fusion combines dense and keyword lists, reranking and MMR then reduce candidates.",
    answerKeywords: ["reciprocal", "fusion", "rerank"],
    relevantMarkers: ["Reciprocal Rank Fusion", "rerankChunks"],
    manualReview: true,
  },
  {
    id: "g06",
    category: "ambiguous",
    question: "What does it do?",
    expectedAnswer: "The available documents do not identify what 'it' refers to.",
    answerKeywords: ["not enough", "documents"],
    relevantMarkers: [],
    history: [{ role: "user", content: "Tell me about ingestion." }],
    expectedCitationCount: 0,
    manualReview: true,
  },
  {
    id: "g07",
    category: "follow_up",
    question: "What are its advantages?",
    expectedAnswer: "Hybrid retrieval improves recall by combining dense and keyword search.",
    answerKeywords: ["hybrid", "dense", "keyword"],
    relevantMarkers: ["hybrid", "dense"],
    history: [
      { role: "user", content: "What is hybrid search?" },
      { role: "assistant", content: "Hybrid search combines dense and keyword retrieval." },
    ],
    manualReview: true,
  },
  {
    id: "g08",
    category: "insufficient",
    question: "What is the company refund policy for enterprise contracts?",
    expectedAnswer: "The uploaded documents do not contain enough information to answer.",
    answerKeywords: ["not enough", "documents"],
    relevantMarkers: [],
    irrelevantMarkers: ["recallix_chunks", "gemini-embedding-001"],
    expectedCitationCount: 0,
    manualReview: true,
  },
  {
    id: "g09",
    category: "numerical",
    question: "What is the default Qdrant batch size and retry delay?",
    expectedAnswer: "The default batch size is 100 and the retry delay is 1000 milliseconds.",
    answerKeywords: ["100", "1000"],
    relevantMarkers: ["batchSize", "retryDelayMs"],
    manualReview: true,
  },
  {
    id: "g10",
    category: "comparison",
    question: "How does dense retrieval differ from keyword retrieval?",
    expectedAnswer:
      "Dense retrieval uses embeddings while keyword retrieval uses PostgreSQL full text search.",
    answerKeywords: ["embedding", "full text", "keyword"],
    relevantMarkers: ["websearch_to_tsquery", "embedding"],
    manualReview: true,
  },
  {
    id: "g11",
    category: "irrelevant",
    question: "Who won the 1998 football world cup?",
    expectedAnswer: "The uploaded documents do not contain enough information to answer.",
    answerKeywords: ["not enough", "documents"],
    relevantMarkers: [],
    irrelevantMarkers: ["recallix_chunks"],
    expectedCitationCount: 0,
    manualReview: true,
  },
  {
    id: "g12",
    category: "complex",
    question: "What does ERR_QDRANT_TIMEOUT mean and how is it handled?",
    expectedAnswer:
      "It indicates a Qdrant timeout and is treated as a retryable retrieval failure.",
    answerKeywords: ["timeout", "retry"],
    relevantMarkers: ["ERR_QDRANT_TIMEOUT"],
    manualReview: true,
  },
];
