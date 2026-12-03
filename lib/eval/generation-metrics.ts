const STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "can", "do", "does", "for",
  "from", "how", "in", "is", "it", "of", "on", "or", "that", "the", "their",
  "this", "to", "was", "what", "when", "where", "which", "who", "why", "with",
]);

export interface GenerationRun {
  queryId: string;
  answer: string;
  expectedAnswer: string;
  answerKeywords: string[];
  contextText: string;
  query: string;
  citations: Array<{ documentId: string; chunkId: string }>;
  availableSources: Array<{ documentId: string; chunkId: string }>;
  insufficientContext: boolean;
  expectedCitationCount?: number;
}

export interface GenerationMetrics {
  answerCorrectness: number;
  faithfulness: number;
  contextRelevance: number;
  answerRelevance: number;
  citationCorrectness: number;
  hallucinationRate: number;
  runCount: number;
  perQuery: Array<{
    queryId: string;
    answerCorrectness: number;
    faithfulness: number;
    contextRelevance: number;
    answerRelevance: number;
    citationCorrectness: number;
    hallucinationRate: number;
  }>;
}

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9_\-.]+/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 1 && !STOP_WORDS.has(token));
}

function coverage(text: string, keywords: string[]): number {
  if (keywords.length === 0) return 0;
  const normalized = text.toLowerCase();
  const matched = keywords.filter((keyword) =>
    normalized.includes(keyword.toLowerCase()),
  ).length;
  return matched / keywords.length;
}

function tokenOverlap(first: string, second: string): number {
  const left = new Set(tokenize(first));
  const right = new Set(tokenize(second));
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const token of left) {
    if (right.has(token)) shared += 1;
  }
  return shared / left.size;
}

function faithfulnessScore(answer: string, context: string): number {
  const sentences = answer
    .split(/[.!?]+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);
  if (sentences.length === 0) return 0;
  const supported = sentences.filter(
    (sentence) => tokenOverlap(sentence, context) >= 0.4,
  ).length;
  return supported / sentences.length;
}

function citationScore(run: GenerationRun): number {
  const available = new Set(
    run.availableSources.map((source) => `${source.documentId}:${source.chunkId}`),
  );
  const valid = run.citations.filter((citation) =>
    available.has(`${citation.documentId}:${citation.chunkId}`),
  ).length;
  if (run.citations.length === 0) {
    return run.expectedCitationCount === 0 ? 1 : 0;
  }
  const accuracy = valid / run.citations.length;
  const expected = run.expectedCitationCount;
  if (expected === undefined) return accuracy;
  const completeness = Math.min(1, valid / Math.max(1, expected));
  return (accuracy + completeness) / 2;
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

export function evaluateGeneration(runs: GenerationRun[]): GenerationMetrics {
  const perQuery = runs.map((run) => {
    const answerCorrectness = Math.min(
      1,
      (coverage(run.answer, run.answerKeywords) +
        tokenOverlap(run.answer, run.expectedAnswer)) /
        2,
    );
    const faithfulness = faithfulnessScore(run.answer, run.contextText);
    const contextRelevance = tokenOverlap(run.query, run.contextText);
    const answerRelevance = tokenOverlap(run.query, run.answer);
    const citationCorrectness = citationScore(run);
    const hallucinationRate = 1 - faithfulness;
    return {
      queryId: run.queryId,
      answerCorrectness,
      faithfulness,
      contextRelevance,
      answerRelevance,
      citationCorrectness,
      hallucinationRate,
    };
  });

  return {
    answerCorrectness: average(perQuery.map((entry) => entry.answerCorrectness)),
    faithfulness: average(perQuery.map((entry) => entry.faithfulness)),
    contextRelevance: average(perQuery.map((entry) => entry.contextRelevance)),
    answerRelevance: average(perQuery.map((entry) => entry.answerRelevance)),
    citationCorrectness: average(perQuery.map((entry) => entry.citationCorrectness)),
    hallucinationRate: average(perQuery.map((entry) => entry.hallucinationRate)),
    runCount: runs.length,
    perQuery,
  };
}
