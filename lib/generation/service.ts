import { hybridRetrieve } from "@/lib/retrieval/hybrid";
import { GenerationError } from "@/lib/generation/errors";
import { resolveGenerationConfig } from "@/lib/generation/config";
import { createGeminiGenerationClient } from "@/lib/generation/client";
import { modelResponseSchema } from "@/lib/generation/schema";
import { buildSystemInstruction, buildUserPrompt, prepareContext } from "@/lib/generation/prompt";
import { resolveCitations } from "@/lib/generation/citations";
import type {
  GenerationConfig,
  GenerationResult,
} from "@/lib/generation/types";
import type {
  RetrievedChunk,
  RetrievalFilters,
  RetrievalMode,
  RetrievalQueryInput,
} from "@/lib/retrieval/types";

export type GenerationRetriever = (
  input: RetrievalQueryInput,
) => Promise<{ results: RetrievedChunk[] }>;

export interface GenerationDeps {
  retrieve: GenerationRetriever;
  client: {
    generate(params: {
      model: string;
      systemInstruction: string;
      userPrompt: string;
      temperature: number;
      maxOutputTokens: number;
      requestTimeoutMs: number;
    }): Promise<string>;
    stream(params: {
      model: string;
      systemInstruction: string;
      userPrompt: string;
      temperature: number;
      maxOutputTokens: number;
      requestTimeoutMs: number;
      onToken: (text: string) => void;
    }): Promise<string>;
  };
  config: Partial<GenerationConfig>;
}

const defaultDeps: GenerationDeps = {
  retrieve: hybridRetrieve,
  client: createGeminiGenerationClient(),
  config: {},
};

const ABSTENTION_ANSWER =
  "I couldn't find enough information in your uploaded documents to answer this question.";

export async function generateGroundedAnswer(
  params: {
    userId: string;
    knowledgeBaseId: string;
    query: string;
    documentId?: string;
    filters?: RetrievalFilters;
    topK?: number;
    retrievalMode?: RetrievalMode;
    history?: Array<{ role: "user" | "assistant"; content: string }>;
    onToken?: (text: string) => void;
    abortSignal?: AbortSignal;
    overrides?: Partial<GenerationDeps>;
  },
  overrides?: Partial<GenerationDeps>,
): Promise<GenerationResult> {
  const deps: GenerationDeps = { ...defaultDeps, ...overrides, ...params.overrides };
  const config = resolveGenerationConfig(deps.config);

  const retrieval = await deps.retrieve({
    userId: params.userId,
    query: params.query,
    knowledgeBaseId: params.knowledgeBaseId,
    filters: { ...(params.filters ?? {}), ...(params.documentId ? { documentId: params.documentId } : {}) },
    config: params.topK ? { topK: params.topK } : undefined,
    mode: params.retrievalMode,
    hybridConfig: params.topK
      ? {
          denseTopK: params.topK,
          keywordTopK: Math.min(100, Math.max(10, params.topK * 2)),
          finalTopK: params.topK,
        }
      : undefined,
  });

  const context = prepareContext(retrieval.results, config.maxContextCharacters);

  if (context.sources.length === 0) {
    return {
      answer: ABSTENTION_ANSWER,
      citations: [],
      insufficientContext: true,
    };
  }

  const generateParams = {
    model: config.model,
    systemInstruction: buildSystemInstruction(),
    userPrompt: buildUserPrompt({
      question: params.query,
      contextText: context.contextText,
      history: params.history,
    }),
    temperature: config.temperature,
    maxOutputTokens: config.maxOutputTokens,
    requestTimeoutMs: config.requestTimeoutMs,
    abortSignal: params.abortSignal,
  };

  const raw = params.onToken
    ? await deps.client.stream({ ...generateParams, onToken: params.onToken }).catch((error: unknown) => {
        if (error instanceof GenerationError) throw error;
        throw new GenerationError("GEMINI_ERROR", "Grounded generation failed", true);
      })
    : await deps.client.generate(generateParams).catch((error: unknown) => {
        if (error instanceof GenerationError) throw error;
        throw new GenerationError("GEMINI_ERROR", "Grounded generation failed", true);
      });

  let parsed: { answer: string; citations: Array<{ source_id: string; chunk_id: string; document_id: string; page_number?: number; quote?: string }>; insufficient_context: boolean };
  try {
    parsed = modelResponseSchema.parse(JSON.parse(raw)) as typeof parsed;
  } catch {
    return {
      answer: ABSTENTION_ANSWER,
      citations: [],
      insufficientContext: true,
    };
  }

  const citations = resolveCitations(parsed.citations, context.sources);
  const insufficientContext = parsed.insufficient_context || citations.length === 0;

  return {
    answer: insufficientContext && citations.length === 0 ? ABSTENTION_ANSWER : parsed.answer,
    citations,
    insufficientContext,
  };
}
