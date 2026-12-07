import { prisma } from "@/lib/db";
import { Prisma, type MembershipRole } from "@/lib/generated/prisma/client";
import {
  citationCreateSchema,
  conversationCreateSchema,
  documentChunkCreateSchema,
  documentCreateSchema,
  knowledgeBaseCreateSchema,
  membershipCreateSchema,
  messageCreateSchema,
  organizationCreateSchema,
  type CitationCreateInput,
  type ConversationCreateInput,
  type DocumentChunkCreateInput,
  type DocumentCreateInput,
  type KnowledgeBaseCreateInput,
  type MembershipCreateInput,
  type MessageCreateInput,
  type OrganizationCreateInput,
} from "@/lib/validation";

export class AuthorizationError extends Error {
  constructor(message = "Not authorized for this organization") {
    super(message);
    this.name = "AuthorizationError";
  }
}

export class NotFoundError extends Error {
  constructor(message = "Resource not found in this organization") {
    super(message);
    this.name = "NotFoundError";
  }
}

export class ConflictError extends Error {
  constructor(message = "Resource already exists") {
    super(message);
    this.name = "ConflictError";
  }
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

export async function requireMembership(
  organizationId: string,
  userId: string,
  roles?: readonly MembershipRole[],
): Promise<{ id: string; role: MembershipRole }> {
  const membership = await prisma.membership.findUnique({
    where: { organizationId_userId: { organizationId, userId } },
    select: { id: true, role: true },
  });

  if (!membership) {
    throw new AuthorizationError();
  }

  if (roles && !roles.includes(membership.role)) {
    throw new AuthorizationError("Insufficient role for this action");
  }

  return membership;
}

async function assertKnowledgeBaseInOrganization(
  organizationId: string,
  knowledgeBaseId: string,
): Promise<void> {
  const knowledgeBase = await prisma.knowledgeBase.findFirst({
    where: { id: knowledgeBaseId, organizationId },
    select: { id: true },
  });
  if (!knowledgeBase) {
    throw new NotFoundError("Knowledge base not found in this organization");
  }
}

async function assertDocumentInOrganization(
  organizationId: string,
  documentId: string,
): Promise<void> {
  const document = await prisma.document.findFirst({
    where: { id: documentId, knowledgeBase: { organizationId } },
    select: { id: true },
  });
  if (!document) {
    throw new NotFoundError("Document not found in this organization");
  }
}

async function assertConversationAccess(
  organizationId: string,
  userId: string,
  conversationId: string,
): Promise<void> {
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, organizationId, userId },
    select: { id: true },
  });
  if (!conversation) {
    throw new NotFoundError("Conversation not found in this organization");
  }
}

export async function createOrganization(input: OrganizationCreateInput) {
  const data = organizationCreateSchema.parse(input);
  try {
    return await prisma.organization.create({ data });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ConflictError("Organization slug already exists");
    }
    throw error;
  }
}

export async function createMembership(
  organizationId: string,
  actorUserId: string,
  input: MembershipCreateInput,
) {
  await requireMembership(organizationId, actorUserId, ["OWNER", "ADMIN"]);
  const data = membershipCreateSchema.parse(input);
  try {
    return await prisma.membership.create({
      data: { ...data, organizationId },
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ConflictError("User is already a member of this organization");
    }
    throw error;
  }
}

export async function listMemberships(
  organizationId: string,
  userId: string,
) {
  await requireMembership(organizationId, userId);
  return prisma.membership.findMany({
    where: { organizationId },
    orderBy: { createdAt: "asc" },
    select: { id: true, userId: true, role: true, createdAt: true },
  });
}

export async function listKnowledgeBases(
  organizationId: string,
  userId: string,
) {
  await requireMembership(organizationId, userId);
  return prisma.knowledgeBase.findMany({
    where: { organizationId },
    orderBy: { createdAt: "desc" },
  });
}

export async function getKnowledgeBase(
  organizationId: string,
  userId: string,
  knowledgeBaseId: string,
) {
  await requireMembership(organizationId, userId);
  return prisma.knowledgeBase.findFirst({
    where: { id: knowledgeBaseId, organizationId },
  });
}

export async function createKnowledgeBase(
  organizationId: string,
  userId: string,
  input: KnowledgeBaseCreateInput,
) {
  await requireMembership(organizationId, userId, ["OWNER", "ADMIN"]);
  const data = knowledgeBaseCreateSchema.parse(input);
  return prisma.knowledgeBase.create({
    data: { ...data, organizationId },
  });
}

export async function getDocument(
  organizationId: string,
  userId: string,
  documentId: string,
) {
  await requireMembership(organizationId, userId);
  return prisma.document.findFirst({
    where: { id: documentId, knowledgeBase: { organizationId } },
  });
}

export async function getOwnedDocument(
  organizationId: string,
  userId: string,
  documentId: string,
) {
  await requireMembership(organizationId, userId);
  return prisma.document.findFirst({
    where: {
      id: documentId,
      uploadedBy: userId,
      knowledgeBase: { organizationId },
      status: { notIn: ["DELETING", "DELETED"] },
    },
  });
}

export async function listDocuments(
  organizationId: string,
  userId: string,
  knowledgeBaseId: string,
) {
  await requireMembership(organizationId, userId);
  await assertKnowledgeBaseInOrganization(organizationId, knowledgeBaseId);
  return prisma.document.findMany({
    where: { knowledgeBaseId, knowledgeBase: { organizationId } },
    orderBy: { createdAt: "desc" },
  });
}

export async function createDocument(
  organizationId: string,
  userId: string,
  input: DocumentCreateInput,
) {
  await requireMembership(organizationId, userId);
  const data = documentCreateSchema.parse(input);
  await assertKnowledgeBaseInOrganization(organizationId, data.knowledgeBaseId);
  try {
    return await prisma.document.create({
      data: { ...data, uploadedBy: userId },
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ConflictError("Storage key already exists");
    }
    throw error;
  }
}

export async function listDocumentChunks(
  organizationId: string,
  userId: string,
  documentId: string,
) {
  await requireMembership(organizationId, userId);
  await assertDocumentInOrganization(organizationId, documentId);
  return prisma.documentChunk.findMany({
    where: { documentId },
    orderBy: { chunkIndex: "asc" },
  });
}

export async function createDocumentChunk(
  organizationId: string,
  userId: string,
  input: DocumentChunkCreateInput,
) {
  await requireMembership(organizationId, userId);
  const data = documentChunkCreateSchema.parse(input);
  await assertDocumentInOrganization(organizationId, data.documentId);
  try {
    return await prisma.documentChunk.create({
      data: { ...data, metadata: data.metadata as Prisma.InputJsonValue },
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ConflictError("Chunk index already exists for this document");
    }
    throw error;
  }
}

export async function getConversation(
  organizationId: string,
  userId: string,
  conversationId: string,
) {
  await requireMembership(organizationId, userId);
  return prisma.conversation.findFirst({
    where: { id: conversationId, organizationId, userId },
  });
}

export async function getConversationWithMessages(
  organizationId: string,
  userId: string,
  conversationId: string,
) {
  await requireMembership(organizationId, userId);
  return prisma.conversation.findFirst({
    where: { id: conversationId, organizationId, userId },
    include: {
      messages: {
        orderBy: { createdAt: "asc" },
        include: {
          citations: {
            orderBy: { createdAt: "asc" },
            include: {
              document: {
                select: {
                  id: true,
                  name: true,
                  mimeType: true,
                },
              },
              chunk: {
                select: {
                  id: true,
                  content: true,
                  chunkIndex: true,
                },
              },
            },
          },
        },
      },
    },
  });
}

export async function deleteConversationForMember(
  organizationId: string,
  userId: string,
  conversationId: string,
) {
  await requireMembership(organizationId, userId);
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, organizationId, userId },
    select: { id: true },
  });
  if (!conversation) {
    throw new NotFoundError("Conversation not found in this organization");
  }
  await prisma.conversation.delete({ where: { id: conversation.id } });
  return conversation;
}

export async function listConversations(
  organizationId: string,
  userId: string,
  knowledgeBaseId?: string,
) {
  await requireMembership(organizationId, userId);
  return prisma.conversation.findMany({
    where: {
      organizationId,
      userId,
      ...(knowledgeBaseId ? { knowledgeBaseId } : {}),
    },
    orderBy: { createdAt: "desc" },
  });
}

export async function createConversation(
  organizationId: string,
  userId: string,
  input: ConversationCreateInput,
) {
  await requireMembership(organizationId, userId);
  const data = conversationCreateSchema.parse(input);
  await assertKnowledgeBaseInOrganization(organizationId, data.knowledgeBaseId);
  return prisma.conversation.create({
    data: { ...data, organizationId, userId },
  });
}

export async function listMessages(
  organizationId: string,
  userId: string,
  conversationId: string,
) {
  await requireMembership(organizationId, userId);
  await assertConversationAccess(organizationId, userId, conversationId);
  return prisma.message.findMany({
    where: { conversationId },
    orderBy: { createdAt: "asc" },
  });
}

export async function createMessage(
  organizationId: string,
  userId: string,
  input: MessageCreateInput,
) {
  await requireMembership(organizationId, userId);
  const data = messageCreateSchema.parse(input);
  await assertConversationAccess(organizationId, userId, data.conversationId);
  return prisma.message.create({ data });
}

export async function createCitation(
  organizationId: string,
  userId: string,
  input: CitationCreateInput,
) {
  await requireMembership(organizationId, userId);
  const data = citationCreateSchema.parse(input);
  await assertDocumentInOrganization(organizationId, data.documentId);

  const document = await prisma.document.findFirst({
    where: {
      id: data.documentId,
      knowledgeBase: { organizationId },
      status: { notIn: ["DELETING", "DELETED"] },
    },
    select: { id: true },
  });
  if (!document) {
    throw new NotFoundError("Document is no longer available");
  }

  const message = await prisma.message.findFirst({
    where: {
      id: data.messageId,
      conversation: { organizationId, userId },
    },
    select: { id: true },
  });
  if (!message) {
    throw new NotFoundError("Message not found in this organization");
  }

  const chunk = await prisma.documentChunk.findFirst({
    where: {
      id: data.chunkId,
      document: { knowledgeBase: { organizationId } },
    },
    select: { documentId: true },
  });
  if (!chunk || chunk.documentId !== data.documentId) {
    throw new NotFoundError("Chunk does not belong to the cited document");
  }

  return prisma.citation.create({ data });
}

export async function listUserOrganizations(userId: string) {
  return prisma.organization.findMany({
    where: { memberships: { some: { userId } } },
    select: { id: true, name: true, slug: true },
    orderBy: { name: "asc" },
  });
}

export async function ensurePersonalWorkspace(userId: string) {
  const existing = await listUserOrganizations(userId);
  if (existing.length > 0) return existing;

  const suffix = crypto.randomUUID().replaceAll("-", "").slice(0, 12);
  const organization = await prisma.organization.create({
    data: {
      name: "My Workspace",
      slug: `workspace-${suffix}`,
      memberships: { create: { userId, role: "OWNER" } },
      knowledgeBases: { create: { name: "My Documents" } },
    },
  });

  return [
    { id: organization.id, name: organization.name, slug: organization.slug },
  ];
}

export async function deleteDocumentForMember(
  organizationId: string,
  userId: string,
  documentId: string,
) {
  await requireMembership(organizationId, userId);
  const document = await prisma.document.findFirst({
    where: { id: documentId, knowledgeBase: { organizationId } },
    select: { id: true, storageKey: true, name: true },
  });
  if (!document) {
    throw new NotFoundError("Document not found in this organization");
  }

  await prisma.$transaction(async (tx) => {
    await tx.document.delete({ where: { id: document.id } });
  });

  return document;
}

export async function markDocumentCleanupFailed(
  organizationId: string,
  userId: string,
  documentId: string,
  reason: string,
) {
  await requireMembership(organizationId, userId);
  await prisma.document.updateMany({
    where: { id: documentId, knowledgeBase: { organizationId } },
    data: { status: "FAILED", errorMessage: reason.slice(0, 2000) },
  });
}

export async function attachBlobUrlToDocument(
  documentId: string,
  storageUrl: string,
  uploadedSize?: number,
) {
  const document = await prisma.document.findUnique({
    where: { id: documentId },
    select: { fileSize: true },
  });
  if (!document) return;

  if (uploadedSize !== undefined && Number(document.fileSize) !== uploadedSize) {
    await prisma.document.update({
      where: { id: documentId },
      data: {
        status: "FAILED",
        errorMessage: "Uploaded file size does not match the authorized size",
      },
    });
    return;
  }

  await prisma.document.update({
    where: { id: documentId },
    data: { storageUrl },
  });
}

export async function getUploadAuthorization(userId: string, documentId: string) {
  const document = await prisma.document.findUnique({
    where: { id: documentId },
    select: {
      id: true,
      storageKey: true,
      status: true,
      mimeType: true,
      fileSize: true,
      uploadedBy: true,
      knowledgeBase: { select: { organizationId: true } },
    },
  });

  if (!document || document.uploadedBy !== userId) {
    throw new NotFoundError("Document not found in this organization");
  }

  await requireMembership(document.knowledgeBase.organizationId, userId);

  return document;
}
