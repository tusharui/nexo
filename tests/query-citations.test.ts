import "dotenv/config";
import assert from "node:assert/strict";
import { test } from "node:test";
import { prepareGenerationContext } from "@/lib/context/service";
import { resolveCitations } from "@/lib/generation/citations";
import type { GenerationSource } from "@/lib/generation/types";
import { citationSourceMap, normalizeCitationMarkers } from "@/lib/query/citations";
import type { RetrievedChunk } from "@/lib/retrieval/types";

function chunk(id: string, content: string): RetrievedChunk {
  return {
    chunkId: id,
    documentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    documentName: "guide.pdf",
    content,
    knowledgeBaseId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    organizationId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    score: 0.9,
    retrievalSource: "dense",
    matchedSources: ["dense"],
    originalRank: 0,
    originalScore: 0.9,
    metadata: { chunkIndex: 0, pageNumber: 4 },
  };
}

test("context blocks expose document ids and citation markers", () => {
  const context = prepareGenerationContext({
    question: "What is hybrid search?",
    chunks: [chunk("dddddddd-dddd-4ddd-8ddd-dddddddddddd", "Hybrid search combines dense and keyword retrieval.")],
    config: { maxEvidenceChunks: 2 },
  });
  assert.equal(context.sources.length, 1);
  assert.match(context.contextText, /Document ID: aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/);
  assert.match(context.contextText, /Citation: \[1\]/);
  assert.match(context.contextText, /Page: 4/);
});

test("citation markers are renumbered to validated citation order", () => {
  const citations = [
    {
      sourceId: "SOURCE_2",
      chunkId: "chunk-2",
      documentId: "doc-2",
      documentName: "second.pdf",
    },
    {
      sourceId: "SOURCE_1",
      chunkId: "chunk-1",
      documentId: "doc-1",
      documentName: "first.pdf",
    },
  ];
  assert.equal(
    normalizeCitationMarkers("Hybrid search [2] and dense [1].", citations),
    "Hybrid search [1] and dense [2].",
  );
  assert.deepEqual(
    citationSourceMap(citations).map((entry) => entry.marker),
    ["[1]", "[2]"],
  );
});

test("fabricated source identifiers and quotes are rejected", () => {
  const sources: GenerationSource[] = [
    {
      sourceId: "SOURCE_1",
      chunkId: "chunk-1",
      documentId: "doc-1",
      documentName: "guide.pdf",
      content: "Hybrid search combines dense and keyword retrieval.",
      score: 0.9,
    },
  ];
  const resolved = resolveCitations(
    [
      {
        source_id: "SOURCE_1",
        chunk_id: "chunk-1",
        document_id: "doc-1",
        quote: "dense and keyword retrieval",
      },
      {
        source_id: "SOURCE_9",
        chunk_id: "chunk-9",
        document_id: "doc-9",
      },
      {
        source_id: "SOURCE_1",
        chunk_id: "chunk-1",
        document_id: "fabricated-doc",
      },
      {
        source_id: "SOURCE_1",
        chunk_id: "chunk-1",
        document_id: "doc-1",
        quote: "a claim absent from the evidence",
      },
    ],
    sources,
  );
  assert.equal(resolved.length, 1);
  assert.equal(resolved[0]?.documentId, "doc-1");
});
