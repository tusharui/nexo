import { evaluateGeneration, type GenerationMetrics, type GenerationRun } from "@/lib/eval/generation-metrics";
import { goldenDataset, type GoldenCase } from "@/lib/eval/golden-dataset";
import { evaluateRetrieval, type RetrievalMetrics, type RetrievalRun } from "@/lib/eval/retrieval-metrics";

export interface EvalContext {
  retrievedChunkIds: string[];
  gradedRelevance?: Record<string, number>;
  contextText: string;
  availableSources: Array<{ documentId: string; chunkId: string }>;
}

export interface EvalAnswer {
  answer: string;
  citations: Array<{ documentId: string; chunkId: string }>;
  insufficientContext: boolean;
}

export interface EvalDeps {
  retrieve: (testCase: GoldenCase) => Promise<EvalContext>;
  generate: (testCase: GoldenCase, context: EvalContext) => Promise<EvalAnswer>;
  cases?: GoldenCase[];
  k?: number;
  label?: string;
  configFingerprint?: Record<string, string | number | boolean>;
}

export interface EvalReport {
  label: string;
  generatedAt: string;
  k: number;
  configFingerprint: Record<string, string | number | boolean>;
  retrieval: RetrievalMetrics;
  generation: GenerationMetrics;
  cases: Array<{
    id: string;
    category: string;
    question: string;
    insufficientContext: boolean;
    citationCount: number;
  }>;
  failures: Array<{ id: string; reason: string }>;
}

export async function evaluateRag(deps: EvalDeps): Promise<EvalReport> {
  const cases = deps.cases ?? goldenDataset;
  const retrievalRuns: RetrievalRun[] = [];
  const generationRuns: GenerationRun[] = [];
  const summaries: EvalReport["cases"] = [];
  const failures: EvalReport["failures"] = [];

  for (const testCase of cases) {
    try {
      const context = await deps.retrieve(testCase);
      const relevantChunkIds = Object.entries(context.gradedRelevance ?? {})
        .filter(([, score]) => score > 0)
        .map(([id]) => id);
      retrievalRuns.push({
        queryId: testCase.id,
        retrievedChunkIds: context.retrievedChunkIds,
        relevantChunkIds,
        gradedRelevance: context.gradedRelevance,
      });

      const answer = await deps.generate(testCase, context);
      generationRuns.push({
        queryId: testCase.id,
        answer: answer.answer,
        expectedAnswer: testCase.expectedAnswer,
        answerKeywords: testCase.answerKeywords,
        contextText: context.contextText,
        query: testCase.question,
        citations: answer.citations,
        availableSources: context.availableSources,
        insufficientContext: answer.insufficientContext,
        expectedCitationCount: testCase.expectedCitationCount,
      });
      summaries.push({
        id: testCase.id,
        category: testCase.category,
        question: testCase.question,
        insufficientContext: answer.insufficientContext,
        citationCount: answer.citations.length,
      });
    } catch (error) {
      failures.push({
        id: testCase.id,
        reason: error instanceof Error ? error.message.slice(0, 300) : "Unknown evaluation failure",
      });
    }
  }

  return {
    label: deps.label ?? "baseline",
    generatedAt: new Date().toISOString(),
    k: deps.k ?? 5,
    configFingerprint: deps.configFingerprint ?? {},
    retrieval: evaluateRetrieval(retrievalRuns, deps.k ?? 5),
    generation: evaluateGeneration(generationRuns),
    cases: summaries,
    failures,
  };
}

export function compareEvalReports(baseline: EvalReport, candidate: EvalReport) {
  const keys = [
    "precisionAtK",
    "recallAtK",
    "hitRateAtK",
    "mrr",
    "ndcgAtK",
  ] as const;
  const generationKeys = [
    "answerCorrectness",
    "faithfulness",
    "contextRelevance",
    "answerRelevance",
    "citationCorrectness",
    "hallucinationRate",
  ] as const;

  return {
    baseline: baseline.label,
    candidate: candidate.label,
    retrieval: Object.fromEntries(
      keys.map((key) => [key, candidate.retrieval[key] - baseline.retrieval[key]]),
    ),
    generation: Object.fromEntries(
      generationKeys.map((key) => [
        key,
        candidate.generation[key] - baseline.generation[key],
      ]),
    ),
  };
}
