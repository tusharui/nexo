import { prisma } from "@/lib/db";
import type { IngestionDocument } from "@/lib/ingestion/types";
import {
  inspectDocumentVectors,
  purgeDocumentVectors,
  type DocumentVectorStatus,
} from "@/lib/qdrant/service";

export async function getDocumentChunkIds(
  documentId: string,
): Promise<string[]> {
  const chunks = await prisma.documentChunk.findMany({
    where: { documentId },
    select: { id: true },
    orderBy: { chunkIndex: "asc" },
  });
  return chunks.map((chunk) => chunk.id);
}

export async function reconcileDocumentVectors(
  document: IngestionDocument,
  chunkIds: string[],
): Promise<DocumentVectorStatus> {
  const status = await inspectDocumentVectors(
    document.id,
    document.organizationId,
    chunkIds,
  );
  if (status.extra.length > 0) {
    await purgeDocumentVectors(document.id, document.organizationId);
    return inspectDocumentVectors(document.id, document.organizationId, chunkIds);
  }
  return status;
}
