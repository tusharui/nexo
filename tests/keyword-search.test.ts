import "dotenv/config";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Prisma } from "@/lib/generated/prisma/client";
import { RetrievalError } from "@/lib/retrieval/errors";
import { buildKeywordQuery, searchKeywordChunks } from "@/lib/retrieval/keyword";
import type { KeywordRow } from "@/lib/retrieval/keyword";

const organizationId = "11111111-1111-4111-8111-111111111111";
const knowledgeBaseId = "22222222-2222-4222-8222-222222222222";
const documentId = "33333333-3333-4333-8333-333333333333";
const chunkId = "44444444-4444-4444-8444-444444444444";

function row(overrides: Partial<KeywordRow> = {}): KeywordRow {
  return {
    chunkId,
    documentId,
    content: "The API returns ERR_QDRANT_TIMEOUT when the vector store is unavailable.",
    knowledgeBaseId,
    organizationId,
    documentName: "troubleshooting.md",
    pageNumber: 7,
    metadataPageNumber: null,
    chunkIndex: 3,
    sectionHeading: "Errors",
    metadataSectionHeading: null,
    startChar: "10",
    endChar: "20",
    characterCount: "10",
    rank: 0.061,
    ...overrides,
  };
}

function capture() {
  const queries: Array<{ sql: string; values: unknown[] }> = [];
  const execute = async (query: Prisma.Sql): Promise<KeywordRow[]> => {
    queries.push({ sql: query.sql, values: query.values as unknown[] });
    return [row()];
  };
  return { queries, execute };
}

test("maps an exact keyword hit to the canonical chunk structure", async () => {
  const { execute } = capture();
  const result = await searchKeywordChunks(
    { organizationId, knowledgeBaseId, query: "ERR_QDRANT_TIMEOUT", limit: 5 },
    { execute },
  );

  assert.equal(result.results.length, 1);
  const chunk = result.results[0]!;
  assert.equal(chunk.chunkId, chunkId);
  assert.equal(chunk.documentId, documentId);
  assert.equal(chunk.documentName, "troubleshooting.md");
  assert.equal(chunk.knowledgeBaseId, knowledgeBaseId);
  assert.equal(chunk.organizationId, organizationId);
  assert.equal(chunk.retrievalSource, "keyword");
  assert.equal(chunk.originalRank, 1);
  assert.equal(chunk.originalScore, 0.061);
  assert.deepEqual(chunk.metadata, {
    chunkIndex: 3,
    pageNumber: 7,
    sectionHeading: "Errors",
    startChar: 10,
    endChar: 20,
    characterCount: 10,
  });
});

test("parameterizes the query and queries both language and simple vectors", async () => {
  const { queries, execute } = capture();
  await searchKeywordChunks(
    { organizationId, knowledgeBaseId, query: "' OR 1=1 --", limit: 5 },
    { execute },
  );

  const query = queries[0]!;
  assert.match(query.sql, /websearch_to_tsquery\('english'::regconfig, \?\)/);
  assert.match(query.sql, /websearch_to_tsquery\('simple'::regconfig, \?\)/);
  assert.match(query.sql, /ts_rank_cd/);
  assert.ok(query.values.includes("' OR 1=1 --"));
  assert.ok(!query.sql.includes("OR 1=1"));
});

test("writes tenant, knowledge-base, document and status filters into SQL", () => {
  const query = buildKeywordQuery({
    organizationId,
    knowledgeBaseId,
    query: "quoted exact phrase",
    limit: 7,
    documentId,
    language: "english",
  });
  assert.match(query.sql, /kb\."organizationId" = \?::uuid/);
  assert.match(query.sql, /kb\."id" = \?::uuid/);
  assert.match(query.sql, /d\."id" = \?::uuid/);
  assert.match(query.sql, /d\."status" IN \('INDEXED', 'COMPLETED'\)/);
  assert.match(query.sql, /LIMIT \?::int/);
  assert.ok(query.values.includes(organizationId));
  assert.ok(query.values.includes(knowledgeBaseId));
  assert.ok(query.values.includes(documentId));
  assert.ok(query.values.includes(7));
});

test("uses only the simple vector when configured", async () => {
  const { queries, execute } = capture();
  await searchKeywordChunks(
    { organizationId, knowledgeBaseId, query: "ERR-42", limit: 5, language: "simple" },
    { execute },
  );
  const sql = queries[0]!.sql;
  assert.match(sql, /'simple'::regconfig/);
  assert.doesNotMatch(sql, /'english'::regconfig/);
});

test("returns no results when nothing matches", async () => {
  const result = await searchKeywordChunks(
    { organizationId, knowledgeBaseId, query: "no-such-term", limit: 5 },
    { execute: async () => [] },
  );
  assert.deepEqual(result.results, []);
  assert.equal(result.diagnostics.keyword.resultCount, 0);
});

test("limits results in SQL instead of loading all chunks into memory", async () => {
  const limit = 8;
  const rows = Array.from({ length: 2000 }, (_, index) =>
    row({ chunkId: `chunk-${index}`, rank: 1 / (index + 1) }),
  );
  const { queries, execute } = capture();
  const result = await searchKeywordChunks(
    { organizationId, knowledgeBaseId, query: "common", limit },
    { execute: async (query: Prisma.Sql) => {
      queries.push({ sql: query.sql, values: query.values as unknown[] });
      return rows.slice(0, limit);
    } },
  );
  assert.ok(queries[0]!.values.includes(limit));
  assert.equal(result.results.length, limit);
});

test("returns an empty result without querying for blank input", async () => {
  let called = false;
  const result = await searchKeywordChunks(
    { organizationId, knowledgeBaseId, query: "   ", limit: 5 },
    {
      execute: async () => {
        called = true;
        return [];
      },
    },
  );
  assert.equal(called, false);
  assert.deepEqual(result.results, []);
});

test("wraps database failures in a retryable RetrievalError", async () => {
  await assert.rejects(
    () =>
      searchKeywordChunks(
        { organizationId, knowledgeBaseId, query: "anything", limit: 5 },
        { execute: async () => { throw new Error("connection refused"); } },
      ),
    (error: unknown) => error instanceof RetrievalError && error.code === "SEARCH_FAILED" && error.retryable,
  );
});
