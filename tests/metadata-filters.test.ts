import "dotenv/config";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Prisma } from "@/lib/generated/prisma/client";
import { RetrievalError } from "@/lib/retrieval/errors";
import { chunkMatchesResolvedFilters } from "@/lib/retrieval/filters/match";
import { buildQdrantFilter } from "@/lib/retrieval/filters/qdrant";
import {
  mergedDocumentIds,
  resolveRetrievalFilters,
  retrievalFilterInputSchema,
} from "@/lib/retrieval/filters/schema";
import { buildFilterSql } from "@/lib/retrieval/filters/sql";
import { hybridRetrieve } from "@/lib/retrieval/hybrid";
import { searchKeywordChunks } from "@/lib/retrieval/keyword";
import { retrieveRelevantChunks } from "@/lib/retrieval/service";
import type { RetrievedChunk } from "@/lib/retrieval/types";

const organizationId = "11111111-1111-4111-8111-111111111111";
const knowledgeBaseId = "22222222-2222-4222-8222-222222222222";
const documentOne = "33333333-3333-4333-8333-333333333333";
const documentTwo = "44444444-4444-4444-8444-444444444444";
const chunkOne = "55555555-5555-4555-8555-555555555555";
const chunkTwo = "66666666-6666-4666-8666-666666666666";

const baseFilters = { organizationId, knowledgeBaseId };

test("accepts supported filters and rejects unknown or malformed fields", () => {
  assert.ok(
    retrievalFilterInputSchema.safeParse({
      documentIds: [documentOne, documentTwo],
      mimeType: "application/pdf",
      fileExtension: ".pdf",
      uploadedAfter: "2025-01-01T00:00:00.000Z",
      tags: ["billing"],
    }).success,
  );
  assert.equal(
    retrievalFilterInputSchema.safeParse({ organizationId }).success,
    false,
  );
  assert.equal(
    retrievalFilterInputSchema.safeParse({ documentIds: ["not-a-uuid"] }).success,
    false,
  );
  assert.equal(
    retrievalFilterInputSchema.safeParse({
      uploadedAfter: "2025-02-01T00:00:00.000Z",
      uploadedBefore: "2025-01-01T00:00:00.000Z",
    }).success,
    false,
  );
  assert.equal(
    retrievalFilterInputSchema.safeParse({ fileExtension: "pdf'; DROP TABLE" }).success,
    false,
  );
});

test("resolves filters with merged IDs and normalized extensions", () => {
  const resolved = resolveRetrievalFilters(
    { documentId: documentOne, documentIds: [documentOne, documentTwo], fileExtension: ".PDF" },
    organizationId,
    knowledgeBaseId,
  );
  assert.deepEqual(mergedDocumentIds(resolved), [documentOne, documentTwo]);
  assert.equal(resolved.fileExtension, "pdf");
  assert.equal(resolved.documentId, undefined);
});

test("builds tenant-first Qdrant filters for identifiers and filenames", () => {
  const filter = buildQdrantFilter(
    resolveRetrievalFilters(
      { documentIds: [documentOne, documentTwo], filename: "guide.md" },
      organizationId,
      knowledgeBaseId,
    ),
  ) as { must: Array<{ key: string; match: Record<string, unknown> }> };
  assert.deepEqual(filter.must[0], { key: "organizationId", match: { value: organizationId } });
  assert.deepEqual(filter.must[1], { key: "knowledgeBaseId", match: { value: knowledgeBaseId } });
  assert.deepEqual(filter.must[2], {
    key: "documentId",
    match: { any: [documentOne, documentTwo] },
  });
  assert.deepEqual(filter.must[3], { key: "filename", match: { value: "guide.md" } });
});

test("SQL conditions are parameterized and include advanced metadata fields", () => {
  const sql: Prisma.Sql = buildFilterSql(
    resolveRetrievalFilters(
      {
        documentIds: [documentOne, documentTwo],
        mimeType: "application/pdf",
        fileExtension: "pdf",
        uploadedAfter: "2025-01-01T00:00:00.000Z",
        uploadedBefore: "2026-01-01T00:00:00.000Z",
        tags: ["billing", "api"],
        categories: ["reference"],
        sourceType: "manual",
      },
      organizationId,
      knowledgeBaseId,
    ),
  );
  assert.match(sql.sql, /kb\."organizationId" = \?::uuid/);
  assert.match(sql.sql, /kb\."id" = \?::uuid/);
  assert.match(sql.sql, /d\."id" IN \(/);
  assert.match(sql.sql, /LOWER\(d\."mimeType"\) = LOWER\(\?\)/);
  assert.match(sql.sql, /LOWER\(d\."originalFilename"\) LIKE LOWER\(\?\)/);
  assert.match(sql.sql, /d\."createdAt" >= \?::timestamptz/);
  assert.match(sql.sql, /d\."createdAt" < \?::timestamptz/);
  assert.match(sql.sql, /'tags' \?\| \?::text\[\]/);
  assert.match(sql.sql, /'categories' \?\| \?::text\[\]/);
  assert.match(sql.sql, /->>'sourceType' = \?/);
  assert.ok(sql.values.includes(documentOne));
  assert.ok(sql.values.includes(documentTwo));
  assert.ok(sql.values.includes("manual"));
});

test("Qdrant and SQL receive the same document identity filters", () => {
  const resolved = resolveRetrievalFilters(
    { documentIds: [documentTwo, documentOne] },
    organizationId,
    knowledgeBaseId,
  );
  const qdrant = buildQdrantFilter(resolved) as { must: Array<{ match: { any?: string[] } }> };
  const sql = buildFilterSql(resolved);
  assert.deepEqual(new Set(qdrant.must[2]!.match.any), new Set([documentOne, documentTwo]));
  assert.ok(sql.values.includes(documentOne));
  assert.ok(sql.values.includes(documentTwo));
});

test("empty filters only enforce tenant and knowledge-base access", () => {
  const qdrant = buildQdrantFilter(resolveRetrievalFilters(undefined, organizationId, knowledgeBaseId)) as {
    must: unknown[];
  };
  const sql = buildFilterSql(resolveRetrievalFilters(undefined, organizationId, knowledgeBaseId));
  assert.equal(qdrant.must.length, 2);
  assert.doesNotMatch(sql.sql, /d\."id" = \?::uuid/);
  assert.doesNotMatch(sql.sql, /"tags"/);
});

function chunk(documentId: string, metadata: Record<string, unknown> = {}): RetrievedChunk {
  return {
    chunkId: documentId === documentOne ? chunkOne : chunkTwo,
    documentId,
    documentName: "guide.md",
    content: "content",
    knowledgeBaseId,
    organizationId,
    score: 0.5,
    retrievalSource: "dense",
    matchedSources: ["dense"],
    originalRank: 1,
    originalScore: 0.5,
    metadata: { chunkIndex: 0, ...metadata },
  };
}

test("post-filters dense chunks against canonical document metadata", () => {
  const target = {
    ...chunk(documentOne),
    document: {
      id: documentOne,
      name: "guide.pdf",
      originalFilename: "guide.pdf",
      mimeType: "application/pdf",
      createdAt: new Date("2025-06-01T00:00:00.000Z"),
    },
    metadata: { tags: ["billing"], categories: ["reference"], sourceType: "manual" },
  };
  assert.equal(
    chunkMatchesResolvedFilters(target, {
      ...baseFilters,
      documentIds: [documentOne],
      filename: "guide.pdf",
      mimeType: "application/pdf",
      fileExtension: "pdf",
      uploadedAfter: "2025-01-01T00:00:00.000Z",
      uploadedBefore: "2026-01-01T00:00:00.000Z",
      tags: ["billing"],
      categories: ["reference"],
      sourceType: "manual",
    }),
    true,
  );
  assert.equal(
    chunkMatchesResolvedFilters(target, { ...baseFilters, mimeType: "text/plain" }),
    false,
  );
});

test("dense retrieval drops candidates rejected by advanced filters", async () => {
  const result = await retrieveRelevantChunks(
    {
      userId: "user-1",
      query: "guide",
      knowledgeBaseId,
      filters: { mimeType: "application/pdf" },
    },
    {
      getAuthorizedKnowledgeBase: async () => ({ id: knowledgeBaseId, organizationId, name: "Docs" }),
      verifyDocumentInKnowledgeBase: async () => true,
      embedQuery: async () => ({ status: "SUCCESS", vector: Array.from({ length: 768 }, () => 0.1) }),
      search: async () => ({
        points: [
          { id: chunkOne, score: 0.9, payload: { chunkId: chunkOne, organizationId, knowledgeBaseId, documentId: documentOne } },
          { id: chunkTwo, score: 0.8, payload: { chunkId: chunkTwo, organizationId, knowledgeBaseId, documentId: documentTwo } },
        ],
      }),
      fetchChunks: async () => [
        {
          ...chunk(documentOne),
          id: chunkOne,
          document: { id: documentOne, name: "a.pdf", originalFilename: "a.pdf", mimeType: "application/pdf", createdAt: new Date() },
        },
        {
          ...chunk(documentTwo),
          id: chunkTwo,
          document: { id: documentTwo, name: "b.txt", originalFilename: "b.txt", mimeType: "text/plain", createdAt: new Date() },
        },
      ] as never,
      retrievalConfig: {},
      embeddingConfig: {},
    },
  );
  assert.deepEqual(result.results.map((item) => item.chunkId), [chunkOne]);
  assert.equal(result.diagnostics.dense.filteredOutCount, 1);
});

test("keyword search rejects invalid filters before touching the database", async () => {
  await assert.rejects(
    () =>
      searchKeywordChunks(
        { ...baseFilters, query: "guide", limit: 5, uploadedAfter: "bad-date" },
        { execute: async () => [] },
      ),
    (error: unknown) => error instanceof RetrievalError && error.code === "INVALID_FILTER",
  );
});

test("hybrid retrieval passes one resolved filter set to both methods", async () => {
  const seen: Record<string, unknown> = {};
  const makeChunk = (id: string): RetrievedChunk => ({
    ...chunk(documentOne),
    chunkId: id,
    documentId: documentOne,
  });
  const result = await hybridRetrieve(
    {
      userId: "user-1",
      query: "guide",
      knowledgeBaseId,
      filters: { documentIds: [documentOne], mimeType: "application/pdf", tags: ["billing"] },
    },
    {
      getAuthorizedKnowledgeBase: async () => ({ id: knowledgeBaseId, organizationId, name: "Docs" }),
      verifyDocumentsInKnowledgeBase: async (ids: string[]) => ids,
      retrieveDense: async (denseInput: Parameters<typeof retrieveRelevantChunks>[0]) => {
        seen.dense = denseInput;
        return {
          results: [makeChunk(chunkOne)],
          diagnostics: {
            mode: "hybrid",
            totalDurationMs: 1,
            dense: { attempted: true, succeeded: true, durationMs: 1, resultCount: 1, filteredOutCount: 2 },
            keyword: { attempted: true, succeeded: false, durationMs: 0, resultCount: 0, filteredOutCount: 0 },
            fusedCount: 1,
            degraded: false,
            failures: [],
          },
        };
      },
      searchKeyword: async (input: Parameters<typeof searchKeywordChunks>[0]) => {
        seen.keyword = input;
        return {
          results: [makeChunk(chunkTwo)],
          diagnostics: {
            mode: "hybrid",
            totalDurationMs: 1,
            dense: { attempted: true, succeeded: false, durationMs: 0, resultCount: 0, filteredOutCount: 0 },
            keyword: { attempted: true, succeeded: true, durationMs: 1, resultCount: 1, filteredOutCount: 0 },
            fusedCount: 1,
            degraded: false,
            failures: [],
          },
        };
      },
    } as never,
  );
  assert.equal((seen.dense as { resolvedFilters: { organizationId: string } }).resolvedFilters.organizationId, organizationId);
  const keywordInput = seen.keyword as { documentIds: string[]; mimeType: string; tags: string[] };
  assert.deepEqual(keywordInput.documentIds, [documentOne]);
  assert.equal(keywordInput.mimeType, "application/pdf");
  assert.deepEqual(keywordInput.tags, ["billing"]);
  assert.equal(result.diagnostics.dense.filteredOutCount, 2);
  assert.equal(result.diagnostics.degraded, false);
});

test("hybrid retrieval fails closed for unauthorized or invalid filters", async () => {
  const deps = {
    getAuthorizedKnowledgeBase: async () => ({ id: knowledgeBaseId, organizationId, name: "Docs" }),
    verifyDocumentsInKnowledgeBase: async () => [],
  };
  await assert.rejects(
    () =>
      hybridRetrieve(
        { userId: "user-1", query: "guide", knowledgeBaseId, filters: { documentId: documentOne } },
        deps as never,
      ),
    (error: unknown) => error instanceof RetrievalError && error.code === "UNAUTHORIZED",
  );
  await assert.rejects(
    () =>
      hybridRetrieve(
        {
          userId: "user-1",
          query: "guide",
          knowledgeBaseId,
          filters: { organizationId } as never,
        },
        deps as never,
      ),
    (error: unknown) => error instanceof RetrievalError && error.code === "INVALID_FILTER",
  );
});
