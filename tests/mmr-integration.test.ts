import "dotenv/config";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { generateGroundedAnswer } from "@/lib/generation/service";
import { directQueryRewrite } from "@/lib/query-rewriting/service";
import { mmrSelect } from "@/lib/mmr/service";
import { rerankChunks } from "@/lib/reranking/service";
import type { MMRDeps, MMRInput } from "@/lib/mmr/types";
import type { RerankInput, RerankProvider } from "@/lib/reranking/types";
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
    metadata: {
      chunkIndex: index,
      pageNumber: index + 1,
    },
  };
}

function mmrDeps(vectors: Map<string, number[]>): Partial<MMRDeps> {
  return {
    fetchVectors: async () => vectors,
    embedQuery: async () => ({ status: "SUCCESS", vector: [1, 0] }),
  };
}

test("retrieves a candidate pool, applies MMR and preserves citations and filters", async () => {
  const chunks = [chunk(0), chunk(1), chunk(2), chunk(3)];
  const vectors = new Map<string, number[]>([
    [chunks[0]!.chunkId, [1, 0]],
    [chunks[1]!.chunkId, [0.999, 0.01]],
    [chunks[2]!.chunkId, [0, 1]],
    [chunks[3]!.chunkId, [0.7, 0.7]],
  ]);
  let retrievalInput: RetrievalQueryInput | undefined;
  let prompt = "";

  const result = await generateGroundedAnswer(
    {
      userId: "user-1",
      knowledgeBaseId,
      query: "How do I delete a document?",
      documentId,
      topK: 2,
      mmr: true,
    },
    {
      rewrite: async ({ query }: { query: string }) => directQueryRewrite(query),
      retrieve: async (input: RetrievalQueryInput) => {
        retrievalInput = input;
        return { results: chunks };
      },
      mmr: (input: MMRInput) => mmrSelect(input, mmrDeps(vectors)),
      client: {
        generate: async (params: { userPrompt: string }) => {
          prompt = params.userPrompt;
          return JSON.stringify({
            answer: "Delete it from the document settings.",
            citations: [
              {
                source_id: "SOURCE_2",
                chunk_id: chunks[2]!.chunkId,
                document_id: documentId,
                page_number: 3,
                quote: "Content of chunk-2",
              },
            ],
            insufficient_context: false,
          });
        },
      },
      mmrConfig: {
        enabled: true,
        lambda: 0.3,
        candidateTopK: 20,
        finalTopK: 2,
      },
      config: {},
    } as never,
  );

  assert.equal(retrievalInput?.hybridConfig?.finalTopK, 20);
  assert.equal(retrievalInput?.filters?.documentId, documentId);
  assert.match(prompt, /Content of chunk-0/);
  assert.match(prompt, /Content of chunk-2/);
  assert.doesNotMatch(prompt, /Content of chunk-1/);
  assert.equal(result.citations.length, 1);
  assert.equal(result.citations[0]?.chunkId, chunks[2]!.chunkId);
  assert.equal(result.citations[0]?.pageNumber, 3);
  assert.equal(result.mmr?.candidateCount, 4);
  assert.equal(result.mmr?.selectedCount, 2);
  assert.equal(result.mmr?.fallbackUsed, false);
});

test("applies MMR after reranking when both are enabled", async () => {
  const chunks = [chunk(0), chunk(1), chunk(2)];
  const vectors = new Map<string, number[]>([
    [chunks[0]!.chunkId, [0, 1]],
    [chunks[1]!.chunkId, [1, 0]],
    [chunks[2]!.chunkId, [0.8, 0.6]],
  ]);
  let providerRequests = 0;
  const provider: RerankProvider = {
    name: "cohere",
    async rerank(request) {
      providerRequests += 1;
      return {
        results: request.documents.map((_, index) => ({
          index,
          relevanceScore: index / 10,
        })),
      };
    },
  };

  const result = await generateGroundedAnswer(
    {
      userId: "user-1",
      knowledgeBaseId,
      query: "deletion policy",
      topK: 2,
      rerank: true,
      mmr: true,
    },
    {
      rewrite: async ({ query }: { query: string }) => directQueryRewrite(query),
      retrieve: async () => ({ results: chunks }),
      rerank: (input: RerankInput) =>
        rerankChunks(input, { provider, sleep: async () => undefined }),
      mmr: (input: MMRInput) => mmrSelect(input, mmrDeps(vectors)),
      client: {
        generate: async () =>
          JSON.stringify({
            answer: "The policy is available.",
            citations: [],
            insufficient_context: true,
          }),
      },
      rerankConfig: {
        enabled: true,
        maxCandidates: 20,
        topN: 2,
      },
      mmrConfig: {
        enabled: true,
        lambda: 0.3,
        candidateTopK: 20,
        finalTopK: 2,
      },
      config: {},
    } as never,
  );

  assert.equal(providerRequests, 1);
  assert.equal(result.rerank?.resultCount, 3);
  assert.equal(result.mmr?.candidateCount, 3);
  assert.equal(result.mmr?.selectedCount, 2);
  assert.equal(result.citations.length, 0);
});
