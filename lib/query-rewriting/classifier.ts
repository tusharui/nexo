import type {
  QueryClassification,
  QueryConversationTurn,
  QueryType,
} from "@/lib/query-rewriting/types";

const TECHNICAL_TOKEN_PATTERNS: RegExp[] = [
  /`[^`]+`/,
  /"[^"]+"/,
  /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/,
  /\b[A-Za-z0-9]+(?:[._/][A-Za-z0-9]+)+\b/,
  /\b[A-Za-z0-9]+(?:_[A-Za-z0-9]+)+\b/,
  /\b[A-Za-z][A-Za-z0-9]*-[A-Za-z0-9]*\d[A-Za-z0-9-]*\b/,
  /\b[A-Za-z0-9]+-[A-Za-z0-9]+-[A-Za-z0-9-]+\b/,
  /\b[a-z]+[A-Z][A-Za-z0-9]*\b/,
  /\b[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\b/i,
  /\bv\d+(?:\.\d+)+\b/i,
  /\b(?:ERR|WARN|E)[_-]?[A-Z0-9]{2,}\b/,
];

const PRONOUN_PATTERN =
  /\b(it|its|it's|they|them|their|theirs|this|that|these|those|there|he|she|his|her|him)\b/i;

const REFERENCE_PATTERN =
  /\b(the one|that one|which one|the other|the other one|the former|the latter|the same|the previous|the above|the first one|the second one|the third one|the last one|the next one|the (?:enterprise|pro|premium|basic|free|standard|team|business) one)\b/i;

const CONTINUATION_PATTERN =
  /^(and|also|so|then|but|what about|how about|why|how so|which one|anything else|more)\b/i;

const CLARIFICATION_PATTERN =
  /\b(clarify|clarification|what do you mean|what does that mean|i don't understand|i do not understand|can you explain (?:that|this)|what exactly|be more specific|which one do you mean)\b/i;

const COMPARISON_PATTERN =
  /\b(vs\.?|versus|compare|compared|comparison|difference between|differences between|better than|worse than|pros and cons|trade-?offs?)\b/i;

const VAGUE_PATTERN =
  /\b(the one|that thing|this thing|the thing|stuff|something|somehow|more details|tell me more|what about)\b/i;

const MULTI_PART_PATTERN =
  /\b(and also|as well as|plus|additionally|furthermore|on the other hand)\b/i;

function normalize(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function wordCount(value: string): number {
  return value.split(/\s+/).filter(Boolean).length;
}

function hasHistory(history: QueryConversationTurn[] | undefined): boolean {
  return Boolean(history?.some((message) => message.content.trim().length > 0));
}

function hasTechnicalToken(query: string): boolean {
  return TECHNICAL_TOKEN_PATTERNS.some((pattern) => pattern.test(query));
}

function isExplicitLookup(query: string): boolean {
  return /^(find|search for|look up|locate|show me the exact|where is)\b/i.test(normalize(query));
}

function isMultiPart(query: string): boolean {
  const questionMarks = (query.match(/\?/g) ?? []).length;
  if (questionMarks > 1) return true;
  if (MULTI_PART_PATTERN.test(query)) return true;
  if (/^(?:\d+[.)]|[-*])\s/m.test(query)) return true;
  if (/;/.test(query) && /\b(how|what|why|when|where|which|who)\b/i.test(query)) return true;
  return /\b(and|also)\b/i.test(query) && wordCount(query) >= 12;
}

function hasFollowUpReference(query: string): boolean {
  return (
    PRONOUN_PATTERN.test(query) ||
    REFERENCE_PATTERN.test(query) ||
    CONTINUATION_PATTERN.test(query)
  );
}

function classification(
  queryType: QueryType,
  requiresRewriting: boolean,
  shouldExpand: boolean,
  reasons: string[],
): QueryClassification {
  return { queryType, requiresRewriting, shouldExpand, reasons };
}

export function classifyQuery(
  query: string,
  history?: QueryConversationTurn[],
): QueryClassification {
  const normalized = normalize(query);
  const contextual = hasHistory(history);
  const short = wordCount(normalized) <= 5;
  const veryShort = wordCount(normalized) <= 3;

  if (normalized.length === 0) {
    return classification("ambiguous", false, false, ["empty_query"]);
  }

  if (hasTechnicalToken(normalized) || isExplicitLookup(normalized)) {
    return classification("keyword_lookup", false, false, ["technical_token_or_explicit_lookup"]);
  }

  if (CLARIFICATION_PATTERN.test(normalized)) {
    return classification("clarification", contextual, contextual, ["clarification_phrase"]);
  }

  if (COMPARISON_PATTERN.test(normalized)) {
    return classification(
      "comparison",
      contextual && (hasFollowUpReference(normalized) || short),
      true,
      ["comparison_phrase"],
    );
  }

  if (isMultiPart(normalized)) {
    return classification(
      "multi_part",
      contextual && hasFollowUpReference(normalized),
      true,
      ["multiple_questions_or_clauses"],
    );
  }

  if (contextual && (hasFollowUpReference(normalized) || short)) {
    return classification("follow_up", true, true, ["contextual_reference"]);
  }

  if (VAGUE_PATTERN.test(normalized) || veryShort) {
    return classification("ambiguous", contextual, contextual, ["underspecified_query"]);
  }

  return classification("standalone", false, false, ["self_contained_query"]);
}

export function needsQueryRewriting(
  query: string,
  history?: QueryConversationTurn[],
): boolean {
  return classifyQuery(query, history).requiresRewriting;
}

export function shouldExpandQuery(
  query: string,
  history?: QueryConversationTurn[],
): boolean {
  return classifyQuery(query, history).shouldExpand;
}
