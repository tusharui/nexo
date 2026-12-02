import { z } from "zod";
import type { ResolvedRetrievalFilters, RetrievalFilterInput } from "@/lib/retrieval/filters/types";

const stringArray = z.array(z.string().trim().min(1).max(100)).max(20);

export const retrievalFilterInputSchema = z
  .object({
    documentId: z.uuid().optional(),
    documentIds: z.array(z.uuid()).max(100).optional(),
    filename: z.string().trim().min(1).max(512).optional(),
    mimeType: z.string().trim().min(1).max(255).optional(),
    fileExtension: z.string().trim().regex(/^\.?[A-Za-z0-9]{1,10}$/).optional(),
    uploadedAfter: z.iso.datetime().optional(),
    uploadedBefore: z.iso.datetime().optional(),
    tags: stringArray.optional(),
    categories: stringArray.optional(),
    sourceType: z.string().trim().min(1).max(100).optional(),
  })
  .strict()
  .refine(
    (value) =>
      !value.uploadedAfter || !value.uploadedBefore || value.uploadedAfter <= value.uploadedBefore,
    { message: "uploadedAfter must not be later than uploadedBefore", path: ["uploadedAfter"] },
  );

export function unique(values: string[] | undefined): string[] | undefined {
  if (!values || values.length === 0) return undefined;
  return [...new Set(values)];
}

export function mergedDocumentIds(filters: RetrievalFilterInput): string[] {
  return unique([...(filters.documentId ? [filters.documentId] : []), ...(filters.documentIds ?? [])]) ?? [];
}

export function normalizeExtension(value: string | undefined): string | undefined {
  if (!value) return undefined;
  return value.replace(/^\./, "").toLowerCase();
}

export function resolveRetrievalFilters(
  input: RetrievalFilterInput | undefined,
  organizationId: string,
  knowledgeBaseId: string,
): ResolvedRetrievalFilters {
  const parsed = retrievalFilterInputSchema.parse(input ?? {});
  const documentIds = mergedDocumentIds(parsed);
  return {
    organizationId,
    knowledgeBaseId,
    ...parsed,
    fileExtension: normalizeExtension(parsed.fileExtension),
    documentIds,
    ...(documentIds.length === 1 ? { documentId: documentIds[0] } : {}),
    ...(documentIds.length !== 1 ? { documentId: undefined } : {}),
    tags: unique(parsed.tags),
    categories: unique(parsed.categories),
  };
}
