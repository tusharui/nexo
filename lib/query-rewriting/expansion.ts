const STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "for",
  "from",
  "how",
  "in",
  "is",
  "it",
  "of",
  "on",
  "or",
  "that",
  "the",
  "this",
  "to",
  "what",
  "when",
  "where",
  "which",
  "why",
  "with",
]);

export function normalizeQueryText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function queryTokens(value: string): string[] {
  return normalizeQueryText(value)
    .split(" ")
    .filter((token) => token.length > 1 && !STOP_WORDS.has(token));
}

export function isNearDuplicateQuery(
  first: string,
  second: string,
  threshold = 0.85,
): boolean {
  const firstNormalized = normalizeQueryText(first);
  const secondNormalized = normalizeQueryText(second);
  if (!firstNormalized || !secondNormalized) return false;
  if (firstNormalized === secondNormalized) return true;

  const firstTokens = new Set(queryTokens(first));
  const secondTokens = new Set(queryTokens(second));
  if (firstTokens.size === 0 || secondTokens.size === 0) return false;

  let overlap = 0;
  for (const token of firstTokens) {
    if (secondTokens.has(token)) overlap += 1;
  }

  const union = firstTokens.size + secondTokens.size - overlap;
  const jaccard = union === 0 ? 0 : overlap / union;
  if (jaccard >= threshold) return true;

  const smaller = Math.min(firstTokens.size, secondTokens.size);
  const larger = Math.max(firstTokens.size, secondTokens.size);
  return smaller >= 3 && overlap === smaller && smaller / larger >= 0.8;
}

export function dedupeQueries(
  queries: string[],
  threshold = 0.85,
): string[] {
  const result: string[] = [];
  for (const query of queries) {
    const trimmed = query.trim().replace(/\s+/g, " ");
    if (!trimmed) continue;
    if (result.some((existing) => isNearDuplicateQuery(existing, trimmed, threshold))) continue;
    result.push(trimmed);
  }
  return result;
}

export function buildSearchQueries(params: {
  originalQuery: string;
  rewrittenQuery: string;
  additionalQueries: string[];
  maxSearchQueries: number;
  nearDuplicateThreshold: number;
}): string[] {
  const primary = params.rewrittenQuery.trim() || params.originalQuery.trim();
  const candidates = [primary, ...params.additionalQueries];
  return dedupeQueries(candidates, params.nearDuplicateThreshold).slice(
    0,
    Math.max(1, params.maxSearchQueries),
  );
}
