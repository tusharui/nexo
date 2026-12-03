import { z } from "zod";
import { QUERY_TYPES } from "@/lib/query-rewriting/types";
import { QueryRewriteError } from "@/lib/query-rewriting/errors";
import type { QueryType } from "@/lib/query-rewriting/types";

export const queryTypeSchema = z.enum(QUERY_TYPES);

export const modelRewriteResponseSchema = z
  .object({
    originalQuery: z.string().optional(),
    rewrittenQuery: z.string().trim().min(1).max(10_000),
    standaloneQuery: z.string().trim().min(1).max(10_000).optional(),
    isFollowUp: z.boolean().optional(),
    resolvedReferences: z.array(z.string().trim().min(1).max(200)).max(20).default([]),
    clarificationNeeded: z.boolean().optional(),
    additionalQueries: z.array(z.string().trim().min(1).max(1000)).max(10).default([]),
    queryType: queryTypeSchema,
    requiresRewriting: z.boolean(),
  })
  .strict();

export type ModelRewriteResponse = z.infer<typeof modelRewriteResponseSchema>;

export const rewriteResponseJsonSchema = {
  type: "object",
  properties: {
    originalQuery: { type: "string" },
    rewrittenQuery: { type: "string" },
    standaloneQuery: { type: "string" },
    isFollowUp: { type: "boolean" },
    resolvedReferences: {
      type: "array",
      items: { type: "string" },
      maxItems: 20,
    },
    clarificationNeeded: { type: "boolean" },
    additionalQueries: {
      type: "array",
      items: { type: "string" },
      maxItems: 10,
    },
    queryType: { type: "string", enum: [...QUERY_TYPES] },
    requiresRewriting: { type: "boolean" },
  },
  required: ["rewrittenQuery", "additionalQueries", "queryType", "requiresRewriting"],
  additionalProperties: false,
};

export const queryRewriteRequestSchema = z.object({
  query: z.string().trim().min(1).max(10_000),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().trim().min(1).max(4000),
      }),
    )
    .max(20)
    .optional(),
});

export interface ExtractedToken {
  value: string;
  exact: boolean;
}

const STRICT_TOKEN_PATTERNS: RegExp[] = [
  /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g,
  /\b[A-Za-z0-9]+(?:[._/][A-Za-z0-9]+)+\b/g,
  /\b[A-Za-z0-9]+(?:_[A-Za-z0-9]+)+\b/g,
  /\b[A-Za-z][A-Za-z0-9]*-[A-Za-z0-9]*\d[A-Za-z0-9-]*\b/g,
  /\b[A-Za-z0-9]+-[A-Za-z0-9]+-[A-Za-z0-9-]+\b/g,
  /\b[a-z]+[A-Z][A-Za-z0-9]*\b/g,
  /\b[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\b/gi,
  /\bv\d+(?:\.\d+)+\b/gi,
  /\b\d{4}-\d{2}-\d{2}\b/g,
  /\b\d+(?:[.,]\d+)?%?\b/g,
  /\b(?:ERR|WARN|E)[_-]?[A-Z0-9]{2,}\b/g,
  /\b[A-Z][A-Z0-9]{2,}\b/g,
];

const QUOTED_PATTERN = /"([^"]{2,120})"|`([^`]{2,120})`/g;
const CAPITALIZED_PATTERN = /\b[A-Z][a-z][A-Za-z0-9]*\b/g;
const CAPITALIZED_PHRASE_PATTERN = /\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)+\b/g;

const COMMON_CAPITALIZED = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "but",
  "by",
  "can",
  "do",
  "does",
  "explain",
  "find",
  "for",
  "from",
  "give",
  "how",
  "i",
  "if",
  "in",
  "is",
  "it",
  "list",
  "me",
  "of",
  "on",
  "or",
  "search",
  "show",
  "tell",
  "that",
  "the",
  "this",
  "to",
  "what",
  "when",
  "where",
  "which",
  "who",
  "why",
  "with",
]);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function uniqueTokens(tokens: ExtractedToken[]): ExtractedToken[] {
  const seen = new Set<string>();
  const result: ExtractedToken[] = [];
  for (const token of tokens) {
    const key = `${token.exact ? "e" : "i"}:${token.value.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(token);
  }
  return result;
}

export function extractStrictTokens(query: string): ExtractedToken[] {
  const tokens: ExtractedToken[] = [];
  for (const pattern of STRICT_TOKEN_PATTERNS) {
    pattern.lastIndex = 0;
    for (const match of query.matchAll(pattern)) {
      if (match[0]) tokens.push({ value: match[0], exact: true });
    }
  }
  return uniqueTokens(tokens);
}

export function extractPreservedTokens(query: string): ExtractedToken[] {
  const tokens: ExtractedToken[] = extractStrictTokens(query);

  QUOTED_PATTERN.lastIndex = 0;
  for (const match of query.matchAll(QUOTED_PATTERN)) {
    const value = match[1] ?? match[2];
    if (value) tokens.push({ value, exact: false });
  }

  CAPITALIZED_PHRASE_PATTERN.lastIndex = 0;
  for (const match of query.matchAll(CAPITALIZED_PHRASE_PATTERN)) {
    tokens.push({ value: match[0], exact: false });
  }

  CAPITALIZED_PATTERN.lastIndex = 0;
  for (const match of query.matchAll(CAPITALIZED_PATTERN)) {
    if (match.index === 0) continue;
    if (COMMON_CAPITALIZED.has(match[0].toLowerCase())) continue;
    tokens.push({ value: match[0], exact: false });
  }

  return uniqueTokens(tokens);
}

export function containsToken(haystack: string, token: ExtractedToken): boolean {
  const flags = token.exact ? "" : "i";
  const pattern = new RegExp(
    `(^|[^A-Za-z0-9])${escapeRegExp(token.value)}([^A-Za-z0-9]|$)`,
    flags,
  );
  return pattern.test(haystack);
}

function normalizeGenerated(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function assertSearchLike(query: string): void {
  if (/^(as an ai|i'm sorry|i am sorry|i cannot|i can't)\b/i.test(query)) {
    throw new QueryRewriteError("INVALID_OUTPUT", "Rewritten query is not a search query");
  }
}

export function validateRewrittenQuery(params: {
  rewrittenQuery: string;
  originalQuery: string;
  historyText: string;
  maxQueryLength: number;
}): string {
  const rewritten = normalizeGenerated(params.rewrittenQuery);
  if (rewritten.length === 0) {
    throw new QueryRewriteError("INVALID_OUTPUT", "Rewritten query is empty");
  }
  if (rewritten.length > params.maxQueryLength) {
    throw new QueryRewriteError("INVALID_OUTPUT", "Rewritten query is too long");
  }
  if (rewritten.length > Math.max(120, params.originalQuery.length * 6)) {
    throw new QueryRewriteError("INVALID_OUTPUT", "Rewritten query expands too far");
  }
  assertSearchLike(rewritten);

  const allowedText = `${params.originalQuery}\n${params.historyText}`;
  for (const token of extractPreservedTokens(rewritten)) {
    if (!containsToken(allowedText, token)) {
      throw new QueryRewriteError(
        "INVALID_OUTPUT",
        "Rewritten query introduces unsupported technical terms",
      );
    }
  }

  for (const token of extractPreservedTokens(params.originalQuery)) {
    if (!containsToken(rewritten, token)) {
      throw new QueryRewriteError(
        "INVALID_OUTPUT",
        "Rewritten query does not preserve required technical terms",
      );
    }
  }

  return rewritten;
}

export function validateAdditionalQuery(params: {
  query: string;
  originalQuery: string;
  rewrittenQuery: string;
  historyText: string;
  maxQueryLength: number;
}): string | null {
  const query = normalizeGenerated(params.query);
  if (query.length === 0 || query.length > params.maxQueryLength) return null;
  if (query.length > Math.max(120, params.originalQuery.length * 6)) return null;
  if (/^(as an ai|i'm sorry|i am sorry|i cannot|i can't)\b/i.test(query)) return null;

  const allowedText = `${params.originalQuery}\n${params.rewrittenQuery}\n${params.historyText}`;
  for (const token of extractStrictTokens(query)) {
    if (!containsToken(allowedText, token)) return null;
  }

  return query;
}

export function parseRewriteResponse(raw: string): ModelRewriteResponse {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new QueryRewriteError("INVALID_JSON", "Gemini response did not contain JSON");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.slice(start, end + 1));
  } catch {
    throw new QueryRewriteError("INVALID_JSON", "Gemini response was not valid JSON");
  }
  const result = modelRewriteResponseSchema.safeParse(parsed);
  if (!result.success) {
    throw new QueryRewriteError("INVALID_OUTPUT", "Gemini response failed schema validation");
  }
  return result.data;
}

export type ParsedQueryType = QueryType;
