import { z } from "zod";
import { prisma } from "@/lib/db";
import { Prisma } from "@/lib/generated/prisma/client";
import { RetrievalError } from "@/lib/retrieval/errors";
import { logRetrievalFailure } from "@/lib/retrieval/log";
import { keywordLanguageSchema } from "@/lib/retrieval/config";
import { buildFilterSql } from "@/lib/retrieval/filters/sql";
import { resolveRetrievalFilters } from "@/lib/retrieval/filters/schema";
import type { RetrievalFilterInput, ResolvedRetrievalFilters } from "@/lib/retrieval/filters/types";
import type {
  KeywordLanguage,
  RetrievedChunk,
  RetrievalResult,
} from "@/lib/retrieval/types";

const keywordSearchInputSchema = z.object({
  organizationId: z.uuid(),
  knowledgeBaseId: z.uuid(),
  query: z.string().max(10_000),
  limit: z.number().int().positive().max(100),
  language: keywordLanguageSchema,
});

export interface KeywordSearchInput extends RetrievalFilterInput {
  organizationId: string;
  knowledgeBaseId: string;
  query: string;
  limit: number;
  language?: KeywordLanguage;
}

export interface KeywordRow {
  chunkId: string;
  documentId: string;
  content: string;
  knowledgeBaseId: string;
  organizationId: string;
  documentName: string;
  pageNumber: number | null;
  metadataPageNumber: string | null;
  chunkIndex: number;
  sectionHeading: string | null;
  metadataSectionHeading: string | null;
  startChar: string | null;
  endChar: string | null;
  characterCount: string | null;
  rank: number;
}

export interface KeywordSearchDeps {
  execute: (query: Prisma.Sql) => Promise<KeywordRow[]>;
}

const defaultDeps: KeywordSearchDeps = {
  execute: (query) => prisma.$queryRaw<KeywordRow[]>(query),
};

function filterInput(input: KeywordSearchInput): RetrievalFilterInput {
  return {
    documentId: input.documentId,
    documentIds: input.documentIds,
    filename: input.filename,
    mimeType: input.mimeType,
    fileExtension: input.fileExtension,
    uploadedAfter: input.uploadedAfter,
    uploadedBefore: input.uploadedBefore,
    tags: input.tags,
    categories: input.categories,
    sourceType: input.sourceType,
  };
}

export function buildKeywordQuery(input: KeywordSearchInput): Prisma.Sql {
  const filters: ResolvedRetrievalFilters = resolveRetrievalFilters(
    filterInput(input),
    input.organizationId,
    input.knowledgeBaseId,
  );
  const englishQuery = Prisma.sql`websearch_to_tsquery('english'::regconfig, ${input.query})`;
  const simpleQuery = Prisma.sql`websearch_to_tsquery('simple'::regconfig, ${input.query})`;
  const primaryQuery = input.language === "simple" ? simpleQuery : englishQuery;
  const primaryVector =
    input.language === "simple" ? Prisma.sql`c."simpleSearchVector"` : Prisma.sql`c."searchVector"`;

  const match =
    input.language === "simple"
      ? Prisma.sql`${primaryVector} @@ ${primaryQuery}`
      : Prisma.sql`(${primaryVector} @@ ${primaryQuery} OR c."simpleSearchVector" @@ ${simpleQuery})`;

  const rank =
    input.language === "simple"
      ? Prisma.sql`ts_rank_cd(${primaryVector}, ${primaryQuery})`
      : Prisma.sql`GREATEST(
          ts_rank_cd(c."searchVector", ${englishQuery}),
          ts_rank_cd(c."simpleSearchVector", ${simpleQuery})
        )`;

  return Prisma.sql`
    SELECT
      c."id" AS "chunkId",
      d."id" AS "documentId",
      c."content" AS "content",
      kb."id" AS "knowledgeBaseId",
      kb."organizationId" AS "organizationId",
      d."name" AS "documentName",
      c."pageNumber" AS "pageNumber",
      c."chunkIndex" AS "chunkIndex",
      c."metadata"->>'sectionHeading' AS "sectionHeading",
      c."metadata"->>'pageNumber' AS "metadataPageNumber",
      c."metadata"->>'startChar' AS "startChar",
      c."metadata"->>'endChar' AS "endChar",
      c."metadata"->>'characterCount' AS "characterCount",
      (${rank})::double precision AS "rank"
    FROM "DocumentChunk" c
    JOIN "Document" d ON d."id" = c."documentId"
    JOIN "KnowledgeBase" kb ON kb."id" = d."knowledgeBaseId"
    WHERE ${buildFilterSql(filters)}
      AND (${match})
    ORDER BY "rank" DESC, c."id" ASC
    LIMIT ${input.limit}::int
  `;
}

function toOptionalInt(value: unknown): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function toChunk(row: KeywordRow, index: number): RetrievedChunk {
  const score = Number(row.rank);
  const rank = index + 1;
  const pageNumber = toOptionalInt(row.pageNumber) ?? toOptionalInt(row.metadataPageNumber);
  const sectionHeading = row.sectionHeading ?? row.metadataSectionHeading ?? undefined;

  return {
    chunkId: row.chunkId,
    documentId: row.documentId,
    documentName: row.documentName,
    content: row.content,
    knowledgeBaseId: row.knowledgeBaseId,
    organizationId: row.organizationId,
    score,
    retrievalSource: "keyword",
    matchedSources: ["keyword"],
    originalRank: rank,
    originalScore: score,
    keyword: { rank, score },
    metadata: {
      chunkIndex: toOptionalInt(row.chunkIndex) ?? 0,
      ...(pageNumber !== undefined ? { pageNumber } : {}),
      ...(sectionHeading ? { sectionHeading } : {}),
      ...(toOptionalInt(row.startChar) !== undefined ? { startChar: toOptionalInt(row.startChar)! } : {}),
      ...(toOptionalInt(row.endChar) !== undefined ? { endChar: toOptionalInt(row.endChar)! } : {}),
      ...(toOptionalInt(row.characterCount) !== undefined
        ? { characterCount: toOptionalInt(row.characterCount)! }
        : {}),
    },
  };
}

export async function searchKeywordChunks(
  input: KeywordSearchInput,
  overrides: Partial<KeywordSearchDeps> = {},
): Promise<RetrievalResult> {
  const deps: KeywordSearchDeps = { ...defaultDeps, ...overrides };
  const parsed = keywordSearchInputSchema.parse({
    ...input,
    language: input.language ?? "english",
  });

  if (parsed.query.trim().length === 0) {
    return emptyKeywordResult();
  }

  try {
    resolveRetrievalFilters(filterInput(input), parsed.organizationId, parsed.knowledgeBaseId);
  } catch {
    throw new RetrievalError("INVALID_FILTER", "Invalid retrieval filters", false);
  }

  const started = Date.now();
  let rows: KeywordRow[];
  try {
    const query = buildKeywordQuery({ ...input, language: parsed.language, limit: parsed.limit });
    rows = await deps.execute(query);
  } catch {
    logRetrievalFailure("keyword", "SEARCH_FAILED", {
      knowledgeBaseId: input.knowledgeBaseId,
      organizationId: input.organizationId,
    });
    throw new RetrievalError("SEARCH_FAILED", "Keyword search failed", true);
  }

  const results = rows.map(toChunk);
  return {
    results,
    diagnostics: {
      mode: "keyword",
      totalDurationMs: Date.now() - started,
      dense: { attempted: false, succeeded: false, durationMs: 0, resultCount: 0, filteredOutCount: 0 },
      keyword: {
        attempted: true,
        succeeded: true,
        durationMs: Date.now() - started,
        resultCount: results.length,
        filteredOutCount: 0,
      },
      fusedCount: results.length,
      degraded: false,
      failures: [],
    },
  };
}

function emptyKeywordResult(): RetrievalResult {
  return {
    results: [],
    diagnostics: {
      mode: "keyword",
      totalDurationMs: 0,
      dense: { attempted: false, succeeded: false, durationMs: 0, resultCount: 0, filteredOutCount: 0 },
      keyword: { attempted: true, succeeded: true, durationMs: 0, resultCount: 0, filteredOutCount: 0 },
      fusedCount: 0,
      degraded: false,
      failures: [],
    },
  };
}
