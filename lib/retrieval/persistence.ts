import { prisma } from "@/lib/db";

export interface AuthorizedKnowledgeBase {
  id: string;
  organizationId: string;
  name: string;
}

export async function getAuthorizedKnowledgeBase(
  userId: string,
  knowledgeBaseId: string,
): Promise<AuthorizedKnowledgeBase | null> {
  const knowledgeBase = await prisma.knowledgeBase.findUnique({
    where: { id: knowledgeBaseId },
    select: { id: true, name: true, organizationId: true },
  });
  if (!knowledgeBase) return null;

  const membership = await prisma.membership.findUnique({
    where: {
      organizationId_userId: {
        organizationId: knowledgeBase.organizationId,
        userId,
      },
    },
    select: { id: true },
  });
  if (!membership) return null;

  return {
    id: knowledgeBase.id,
    organizationId: knowledgeBase.organizationId,
    name: knowledgeBase.name,
  };
}

export async function verifyDocumentInKnowledgeBase(
  documentId: string,
  knowledgeBaseId: string,
  organizationId: string,
): Promise<boolean> {
  const document = await prisma.document.findFirst({
    where: {
      id: documentId,
      knowledgeBaseId,
      knowledgeBase: { organizationId },
    },
    select: { id: true },
  });
  return Boolean(document);
}

export async function verifyDocumentsInKnowledgeBase(
  documentIds: string[],
  knowledgeBaseId: string,
  organizationId: string,
): Promise<string[]> {
  if (documentIds.length === 0) return [];
  const documents = await prisma.document.findMany({
    where: {
      id: { in: documentIds },
      knowledgeBaseId,
      knowledgeBase: { organizationId },
    },
    select: { id: true },
  });
  return documents.map((document) => document.id);
}

export async function fetchChunksByIds(
  organizationId: string,
  knowledgeBaseId: string,
  chunkIds: string[],
) {
  if (chunkIds.length === 0) return [];
  return prisma.documentChunk.findMany({
    where: {
      id: { in: chunkIds },
      document: {
        knowledgeBaseId,
        knowledgeBase: { organizationId },
        status: { in: ["INDEXED", "COMPLETED"] },
      },
    },
    select: {
      id: true,
      chunkIndex: true,
      content: true,
      pageNumber: true,
      metadata: true,
      document: {
        select: {
          id: true,
          name: true,
          originalFilename: true,
          mimeType: true,
          createdAt: true,
        },
      },
    },
  });
}
