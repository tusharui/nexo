import "dotenv/config";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { generateGroundedAnswer } from "@/lib/generation/service";
import { directQueryRewrite } from "@/lib/query-rewriting/service";
import { rerankChunks } from "@/lib/reranking/service";
import type {
  RerankInput,
  RerankProvider,
  RerankProviderRequest,
} from "@/lib/reranking/types";
import type { RetrievedChunk, RetrievalQueryInput } from "@/lib/retrieval/types";

const organizationId = "11111111-1111-4111-8111-111111111111";
const knowledgeBaseId = "22222222-2222-4222-8222-222222222222";
const documentId = "33333333-3333-4333-8333-333333333333";

const originalInfo = console.info;
before(() => {
  console.info = () => undefined;
});
after(() => {
  console.info = originalInfo;
});

function chunk(index: number): RetrievedChunk {
  return {
    chunkId: `44444444-4444-4444-8444-${String(index).padStart(12, "0")}`,
    documentId,
    documentName: "handbook.md",
    content: `Content of chunk-${index}`,
    knowledgeBaseId,
    organizationId,
    score: 1 - index / 100,
    retrievalSource: "dense",
    matchedSources: ["dense", "keyword"],
    originalRank: index + 1,
    originalScore: 1 - index / 100,
    matchedLists: 2,
    metadata: {
      chunkIndex: index,
      pageNumber: index + 1,
    },
  };
}

test("retrieves a candidate pool, reranks it, and preserves citations and filters", async () => {
  const chunks = Array.from({ length: 20 }, (_, index) => chunk(index));
  let retrievalInput: RetrievalQueryInput | undefined;
  let providerRequest: RerankProviderRequest | undefined;
  let prompt = "";

  const provider: RerankProvider = {
    name: "cohere",
    async rerank(input) {
      providerRequest = input;
      return {
        results: input.documents.map((_, index) => ({
          index,
          relevanceScore: index / 100,
        })),
      };
    },
  };

  const result = await generateGroundedAnswer(
    {
      userId: "user-1",
      knowledgeBaseId,
      query: "How do I delete a document?",
      documentId,
      topK: 5,
      rerank: true,
      rerankConfig: {
        enabled: true,
        maxCandidates: 20,
        topN: 5,
      },
    },
    {
      rewrite: async ({ query }: { query: string }) => directQueryRewrite(query),
      retrieve: async (input: RetrievalQueryInput) => {
        retrievalInput = input;
        return { results: chunks };
      },
      rerank: (input: RerankInput) =>
        rerankChunks(input, {
          provider,
          sleep: async () => undefined,
        }),
      client: {
        generate: async (params: { userPrompt: string }) => {
          prompt = params.userPrompt;
          return JSON.stringify({
            answer: "Delete it from the document settings.",
            citations: [
              {
                source_id: "SOURCE_1",
                chunk_id: chunks[19]!.chunkId,
                document_id: documentId,
                page_number: 20,
                quote: "Content of chunk-19",
              },
            ],
            insufficient_context: false,
          });
        },
      },
      rerankConfig: {
        enabled: true,
        maxCandidates: 20,
        topN: 5,
      },
      config: {},
    } as never,
  );

  assert.equal(retrievalInput?.hybridConfig?.finalTopK, 20);
  assert.equal(retrievalInput?.filters?.documentId, documentId);
  assert.equal(providerRequest?.documents.length, 20);
  assert.equal(providerRequest?.query, "How do I delete a document?");
  assert.match(prompt, /Content of chunk-19/);
  assert.doesNotMatch(prompt, /Content of chunk-0/);
  assert.equal(result.citations.length, 1);
  assert.equal(result.citations[0]?.chunkId, chunks[19]!.chunkId);
  assert.equal(result.citations[0]?.pageNumber, 20);
  assert.equal(result.rerank?.candidateCount, 20);
  assert.equal(result.rerank?.rerankedCount, 20);
  assert.equal(result.rerank?.resultCount, 5);
  assert.equal(result.rerank?.fallbackUsed, false);
});

test("keeps the original retrieval order when reranking falls back", async () => {
  const chunks = [chunk(0), chunk(1), chunk(2)];
  let prompt = "";
  const provider: RerankProvider = {
    name: "cohere",
    async rerank() {
      return { results: [{ index: 99, relevanceScore: 1 }] };
    },
  };

  const result = await generateGroundedAnswer(
    {
      userId: "user-1",
      knowledgeBaseId,
      query: "How do I delete a document?",
      topK: 2,
      rerank: true,
    },
    {
      rewrite: async ({ query }: { query: string }) => directQueryRewrite(query),
      retrieve: async (_input: RetrievalQueryInput) => ({ results: chunks }),
      rerank: (input: RerankInput) =>
        rerankChunks(input, {
          provider,
          sleep: async () => undefined,
        }),
      client: {
        generate: async (params: { userPrompt: string }) => {
          prompt = params.userPrompt;
          return JSON.stringify({
            answer: "Delete it from the document settings.",
            citations: [
              {
                source_id: "SOURCE_1",
                chunk_id: chunks[0]!.chunkId,
                document_id: documentId,
                quote: "Content of chunk-0",
              },
            ],
            insufficient_context: false,
          });
        },
      },
      rerankConfig: {
        enabled: true,
        maxCandidates: 20,
        topN: 2,
      },
      config: {},
    } as never,
  );

  assert.match(prompt, /Content of chunk-0/);
  assert.doesNotMatch(prompt, /Content of chunk-2/);
  assert.equal(result.rerank?.fallbackUsed, true);
  assert.equal(result.rerank?.failureCode, "INVALID_RESPONSE");
  assert.equal(result.citations[0]?.chunkId, chunks[0]!.chunkId);
});
