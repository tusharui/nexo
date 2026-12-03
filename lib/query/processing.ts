import { normalizeQueryText, queryTokens } from "@/lib/query-rewriting/expansion";
import { classifyQuery } from "@/lib/query-rewriting/classifier";
import { resolveQueryEngineConfig } from "@/lib/query/config";
import type { QueryType } from "@/lib/query-rewriting/types";

export class QueryProcessingError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(message: string, code = "INVALID_QUERY", status = 400) {
    super(message);
    this.name = "QueryProcessingError";
    this.code = code;
    this.status = status;
  }
}

export interface ProcessedQuery {
  originalQuery: string;
  normalizedQuery: string;
  queryType: QueryType;
  tokenCount: number;
  requiresRewriting: boolean;
  shouldExpand: boolean;
  reasons: string[];
}

export function processQuery(
  query: unknown,
  history: Array<{ role: "user" | "assistant"; content: string }> = [],
): ProcessedQuery {
  if (typeof query !== "string") {
    throw new QueryProcessingError("A question is required");
  }
  const originalQuery = query.trim();
  if (originalQuery.length === 0) {
    throw new QueryProcessingError("The question cannot be empty");
  }
  const config = resolveQueryEngineConfig();
  if (originalQuery.length > config.NEXO_QUERY_MAX_QUERY_LENGTH) {
    throw new QueryProcessingError("The question is too long");
  }

  const normalizedQuery = normalizeQueryText(originalQuery);
  if (normalizedQuery.length === 0) {
    throw new QueryProcessingError("The question contains no usable text");
  }

  const classification = classifyQuery(
    normalizedQuery,
    history.map((message) => ({ role: message.role, content: message.content })),
  );

  return {
    originalQuery,
    normalizedQuery,
    queryType: classification.queryType,
    tokenCount: queryTokens(normalizedQuery).length,
    requiresRewriting: classification.requiresRewriting,
    shouldExpand: classification.shouldExpand,
    reasons: classification.reasons,
  };
}
