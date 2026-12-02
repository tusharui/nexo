import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  createCitation,
  createConversation,
  createDocument,
  createDocumentChunk,
  createKnowledgeBase,
  createMembership,
  createMessage,
  createOrganization,
  getDocument,
  getKnowledgeBase,
  listDocumentChunks,
  listDocuments,
  listKnowledgeBases,
  listMessages,
  requireMembership,
} from "@/lib/db/access";

function hasCode(code: string) {
  return (error: unknown): boolean =>
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === code;
}

async function main() {
  const suffix = randomUUID().slice(0, 8);
  const owner = `user_owner_${suffix}`;
  const member = `user_member_${suffix}`;
  const outsider = `user_outside_${suffix}`;

  const orgA = await createOrganization({
    name: "Smoke Org A",
    slug: `smoke-a-${suffix}`,
  });
  const orgB = await createOrganization({
    name: "Smoke Org B",
    slug: `smoke-b-${suffix}`,
  });
  console.log("PASS organization creation");

  try {
    await prisma.membership.create({
      data: { organizationId: orgA.id, userId: owner, role: "OWNER" },
    });
    await prisma.membership.create({
      data: { organizationId: orgB.id, userId: outsider, role: "OWNER" },
    });

    const membership = await createMembership(orgA.id, owner, {
      userId: member,
      role: "MEMBER",
    });
    assert.equal(membership.organizationId, orgA.id);
    assert.equal(membership.role, "MEMBER");
    console.log("PASS membership creation");

    await assert.rejects(
      () => createMembership(orgA.id, owner, { userId: member }),
      ConflictError,
    );
    await assert.rejects(
      () =>
        prisma.membership.create({
          data: { organizationId: orgA.id, userId: member, role: "MEMBER" },
        }),
      hasCode("P2002"),
    );
    console.log("PASS duplicate membership prevention");

    await assert.rejects(
      () => requireMembership(orgB.id, owner),
      AuthorizationError,
    );
    console.log("PASS membership authorization check");

    const kbA = await createKnowledgeBase(orgA.id, owner, {
      name: "Docs A",
      description: "Smoke knowledge base",
    });
    const kbB = await createKnowledgeBase(orgB.id, outsider, {
      name: "Docs B",
    });
    assert.equal(kbA.organizationId, orgA.id);
    assert.equal((await listKnowledgeBases(orgA.id, member)).length, 1);
    console.log("PASS knowledge base creation and scoped listing");

    const document = await createDocument(orgA.id, owner, {
      knowledgeBaseId: kbA.id,
      name: "spec.pdf",
      originalFilename: "spec.pdf",
      mimeType: "application/pdf",
      fileSize: 2048,
      storageKey: `smoke/${suffix}/spec.pdf`,
      status: "COMPLETED",
      totalChunks: 2,
    });
    assert.equal(document.uploadedBy, owner);
    assert.equal((await listDocuments(orgA.id, member, kbA.id)).length, 1);
    console.log("PASS document creation");

    const documentB = await createDocument(orgB.id, outsider, {
      knowledgeBaseId: kbB.id,
      name: "other.pdf",
      originalFilename: "other.pdf",
      mimeType: "application/pdf",
      fileSize: 1024,
      storageKey: `smoke/${suffix}/other.pdf`,
    });

    const chunk = await createDocumentChunk(orgA.id, owner, {
      documentId: document.id,
      chunkIndex: 0,
      content: "Recallix stores chunk text in Neon.",
      tokenCount: 8,
      pageNumber: 1,
      metadata: { section: "intro", tags: ["rag", "neon"] },
    });
    assert.ok(chunk.id);
    assert.deepEqual(chunk.metadata, {
      section: "intro",
      tags: ["rag", "neon"],
    });
    await assert.rejects(
      () =>
        createDocumentChunk(orgA.id, owner, {
          documentId: document.id,
          chunkIndex: 0,
          content: "duplicate",
          tokenCount: 1,
        }),
      ConflictError,
    );
    assert.equal((await listDocumentChunks(orgA.id, member, document.id)).length, 1);
    console.log("PASS document chunk creation and unique index");

    const conversation = await createConversation(orgA.id, owner, {
      knowledgeBaseId: kbA.id,
      title: "Smoke chat",
    });
    assert.equal(conversation.userId, owner);
    assert.equal(conversation.organizationId, orgA.id);
    console.log("PASS conversation creation");

    const userMessage = await createMessage(orgA.id, owner, {
      conversationId: conversation.id,
      role: "USER",
      content: "What is Recallix?",
    });
    const assistantMessage = await createMessage(orgA.id, owner, {
      conversationId: conversation.id,
      role: "ASSISTANT",
      content: "A RAG SaaS application.",
    });
    assert.equal((await listMessages(orgA.id, owner, conversation.id)).length, 2);
    console.log("PASS message creation");

    const citation = await createCitation(orgA.id, owner, {
      messageId: assistantMessage.id,
      documentId: document.id,
      chunkId: chunk.id,
      pageNumber: 1,
      quotedText: "Recallix stores chunk text in Neon.",
    });
    assert.equal(citation.chunkId, chunk.id);
    console.log("PASS citation creation");

    await assert.rejects(
      () =>
        createCitation(orgA.id, owner, {
          messageId: assistantMessage.id,
          documentId: document.id,
          chunkId: randomUUID(),
        }),
      NotFoundError,
    );
    await assert.rejects(
      () =>
        prisma.citation.create({
          data: {
            messageId: assistantMessage.id,
            documentId: document.id,
            chunkId: randomUUID(),
          },
        }),
      hasCode("P2003"),
    );
    console.log("PASS citation referential integrity");

    await assert.rejects(
      () => getKnowledgeBase(orgB.id, owner, kbB.id),
      AuthorizationError,
    );
    assert.equal(await getKnowledgeBase(orgA.id, owner, kbB.id), null);
    assert.equal(await getDocument(orgA.id, member, documentB.id), null);
    await assert.rejects(
      () => listDocumentChunks(orgA.id, member, documentB.id),
      NotFoundError,
    );
    await assert.rejects(
      () =>
        createMessage(orgA.id, member, {
          conversationId: conversation.id,
          role: "USER",
          content: "not the conversation owner",
        }),
      NotFoundError,
    );
    console.log("PASS organization-scoped queries");

    await prisma.organization.delete({ where: { id: orgA.id } });

    assert.equal(await prisma.knowledgeBase.count({ where: { organizationId: orgA.id } }), 0);
    assert.equal(await prisma.document.count({ where: { id: document.id } }), 0);
    assert.equal(await prisma.documentChunk.count({ where: { id: chunk.id } }), 0);
    assert.equal(await prisma.conversation.count({ where: { id: conversation.id } }), 0);
    assert.equal(await prisma.message.count({ where: { id: userMessage.id } }), 0);
    assert.equal(await prisma.citation.count({ where: { id: citation.id } }), 0);
    assert.equal(await prisma.membership.count({ where: { organizationId: orgA.id } }), 0);
    console.log("PASS cascading deletion");

    assert.equal(await prisma.knowledgeBase.count({ where: { id: kbB.id } }), 1);
    console.log("PASS isolation from other organizations");
  } finally {
    await prisma.organization.deleteMany({
      where: { id: { in: [orgA.id, orgB.id] } },
    });
    await prisma.$disconnect();
  }

  console.log("ALL DATABASE SMOKE TESTS PASSED");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
