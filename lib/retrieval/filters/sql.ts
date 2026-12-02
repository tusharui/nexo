import { Prisma } from "@/lib/generated/prisma/client";
import { mergedDocumentIds } from "@/lib/retrieval/filters/schema";
import type { ResolvedRetrievalFilters } from "@/lib/retrieval/filters/types";

export function buildFilterSql(filters: ResolvedRetrievalFilters): Prisma.Sql {
  const conditions: Prisma.Sql[] = [
    Prisma.sql`kb."organizationId" = ${filters.organizationId}::uuid`,
    Prisma.sql`kb."id" = ${filters.knowledgeBaseId}::uuid`,
    Prisma.sql`d."status" IN ('INDEXED', 'COMPLETED')`,
  ];

  const documentIds = mergedDocumentIds(filters);
  if (documentIds.length === 1) {
    conditions.push(Prisma.sql`d."id" = ${documentIds[0]}::uuid`);
  } else if (documentIds.length > 1) {
    conditions.push(
      Prisma.sql`d."id" IN (${Prisma.join(documentIds.map((id) => Prisma.sql`${id}::uuid`))})`,
    );
  }

  if (filters.filename) {
    conditions.push(
      Prisma.sql`(d."name" = ${filters.filename} OR d."originalFilename" = ${filters.filename})`,
    );
  }
  if (filters.mimeType) {
    conditions.push(Prisma.sql`LOWER(d."mimeType") = LOWER(${filters.mimeType})`);
  }
  if (filters.fileExtension) {
    conditions.push(Prisma.sql`LOWER(d."originalFilename") LIKE LOWER(${'%.' + filters.fileExtension})`);
  }
  if (filters.uploadedAfter) {
    conditions.push(Prisma.sql`d."createdAt" >= ${filters.uploadedAfter}::timestamptz`);
  }
  if (filters.uploadedBefore) {
    conditions.push(Prisma.sql`d."createdAt" < ${filters.uploadedBefore}::timestamptz`);
  }
  if (filters.tags && filters.tags.length > 0) {
    conditions.push(Prisma.sql`c."metadata"->'tags' ?| ${filters.tags}::text[]`);
  }
  if (filters.categories && filters.categories.length > 0) {
    conditions.push(Prisma.sql`c."metadata"->'categories' ?| ${filters.categories}::text[]`);
  }
  if (filters.sourceType) {
    conditions.push(Prisma.sql`c."metadata"->>'sourceType' = ${filters.sourceType}`);
  }

  return Prisma.sql`${Prisma.join(conditions, " AND ")}`;
}
