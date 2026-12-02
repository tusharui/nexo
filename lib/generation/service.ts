import { retrieveRelevantChunks } from "@/lib/retrieval/service";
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

export interface GenerationDeps {
  retrieve: typeof retrieveRelevantChunks;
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
  retrieve: retrieveRelevantChunks,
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
    topK?: number;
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
    filters: params.documentId ? { documentId: params.documentId } : undefined,
    config: params.topK ? { topK: params.topK } : undefined,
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
