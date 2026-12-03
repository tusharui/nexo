import type { QueryType } from "@/lib/query-rewriting/types";

export interface QueryRewriteEvalCase {
  id: string;
  query: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  expectedQueryType: QueryType;
  markers: string[];
}

export const queryRewriteEvaluationDataset: QueryRewriteEvalCase[] = [
  {
    id: "follow-up-enterprise-plan",
    query: "What about the enterprise one?",
    history: [
      { role: "user", content: "Explain NEXO's pricing plans." },
      {
        role: "assistant",
        content: "NEXO offers Basic, Pro and Enterprise plans with different limits.",
      },
    ],
    expectedQueryType: "follow_up",
    markers: ["enterprise", "pricing"],
  },
  {
    id: "follow-up-document-deletion",
    query: "How does it work?",
    history: [
      { role: "user", content: "How does document deletion work?" },
      {
        role: "assistant",
        content: "Deletion removes PostgreSQL rows, Qdrant points and stored files.",
      },
    ],
    expectedQueryType: "follow_up",
    markers: ["deleteDocumentIndex", "Qdrant"],
  },
  {
    id: "ambiguous-failed-deletion",
    query: "What about the failed one?",
    history: [
      { role: "user", content: "What happens when document deletion fails?" },
      {
        role: "assistant",
        content: "Failed deletion jobs retain a FAILED status and an error message.",
      },
    ],
    expectedQueryType: "follow_up",
    markers: ["FAILED", "deletion"],
  },
  {
    id: "error-code-follow-up",
    query: "How do I fix it?",
    history: [
      { role: "user", content: "What does ERR_QDRANT_TIMEOUT mean?" },
      {
        role: "assistant",
        content: "ERR_QDRANT_TIMEOUT means the Qdrant request exceeded its timeout.",
      },
    ],
    expectedQueryType: "follow_up",
    markers: ["ERR_QDRANT_TIMEOUT"],
  },
  {
    id: "comparison-retrieval-methods",
    query: "Compare dense and keyword retrieval.",
    history: [],
    expectedQueryType: "comparison",
    markers: ["dense", "keyword"],
  },
  {
    id: "multi-part-embedding-indexing",
    query: "How are chunks embedded? How are they indexed in Qdrant?",
    history: [],
    expectedQueryType: "multi_part",
    markers: ["embedding", "Qdrant"],
  },
  {
    id: "keyword-lookup-error",
    query: "What does ERR_QDRANT_TIMEOUT mean?",
    history: [],
    expectedQueryType: "keyword_lookup",
    markers: ["ERR_QDRANT_TIMEOUT"],
  },
  {
    id: "standalone-tenant-isolation",
    query: "How does NEXO keep documents from different teams separate?",
    history: [],
    expectedQueryType: "standalone",
    markers: ["organizationId", "knowledgeBaseId"],
  },
  {
    id: "clarification-plan-details",
    query: "Can you clarify what the second one includes?",
    history: [
      { role: "user", content: "What plans are available?" },
      { role: "assistant", content: "The Basic and Pro plans are available." },
    ],
    expectedQueryType: "clarification",
    markers: ["Pro", "plan"],
  },
  {
    id: "numeric-constraint",
    query: "What is the retention period for the 30-day trial?",
    history: [],
    expectedQueryType: "standalone",
    markers: ["retention", "trial"],
  },
];
