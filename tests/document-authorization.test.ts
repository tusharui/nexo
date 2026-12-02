import "dotenv/config";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import {
  AuthorizationError,
  deleteDocumentForMember,
  getDocument,
  listDocuments,
  markDocumentCleanupFailed,
  NotFoundError,
} from "@/lib/db/access";
import {
  deleteDocument,
  type DocumentDeletionDeps,
} from "@/lib/documents/service";

const suffix = randomUUID().slice(0, 8);
const owner = `user_owner_${suffix}`;
const member = `user_member_${suffix}`;
const outsider = `user_other_${suffix}`;

let organizationA!: { id: string };
let organizationB!: { id: string };
let knowledgeBaseA!: { id: string };
let documentA!: { id: string; storageKey: string };
let documentB!: { id: string; storageKey: string };

before(async () => {
  organizationA = await prisma.organization.create({
    data: { name: "Upload Org A", slug: `upload-a-${suffix}` },
  });
  organizationB = await prisma.organization.create({
    data: { name: "Upload Org B", slug: `upload-b-${suffix}` },
  });
  await prisma.membership.createMany({
    data: [
      { organizationId: organizationA.id, userId: owner, role: "OWNER" },
      { organizationId: organizationA.id, userId: member, role: "MEMBER" },
      { organizationId: organizationB.id, userId: outsider, role: "OWNER" },
    ],
  });
  knowledgeBaseA = await prisma.knowledgeBase.create({
    data: { organizationId: organizationA.id, name: "Upload docs" },
  });
  documentA = await prisma.document.create({
    data: {
      knowledgeBaseId: knowledgeBaseA.id,
      uploadedBy: owner,
      name: "alpha.pdf",
      originalFilename: "alpha.pdf",
      mimeType: "application/pdf",
      fileSize: 1000,
      storageKey: `organizations/${organizationA.id}/documents/${randomUUID()}.pdf`,
      status: "PENDING",
    },
  });
  documentB = await prisma.document.create({
    data: {
      knowledgeBaseId: knowledgeBaseA.id,
      uploadedBy: owner,
      name: "beta.txt",
      originalFilename: "beta.txt",
      mimeType: "text/plain",
      fileSize: 500,
      storageKey: `organizations/${organizationA.id}/documents/${randomUUID()}.txt`,
      status: "PENDING",
    },
  });
});

after(async () => {
  await prisma.organization.deleteMany({
    where: { id: { in: [organizationA.id, organizationB.id] } },
  });
  await prisma.$disconnect();
});

function depsWithStubbedBlob(onDelete: (path: string) => void): DocumentDeletionDeps {
  return {
    getDocument: async (organizationId, userId, documentId) =>
      await getDocument(organizationId, userId, documentId),
    deleteRecord: async (organizationId, userId, documentId) => {
      await deleteDocumentForMember(organizationId, userId, documentId);
    },
    markCleanupFailed: async (organizationId, userId, documentId, reason) => {
      await markDocumentCleanupFailed(organizationId, userId, documentId, reason);
    },
    blob: {
      delete: async (path) => {
        onDelete(path);
      },
    },
  };
}

test("organization members can list and retrieve their documents", async () => {
  const documents = await listDocuments(organizationA.id, member, knowledgeBaseA.id);
  assert.equal(documents.length, 2);
  const document = await getDocument(organizationA.id, member, documentA.id);
  assert.equal(document?.storageKey, documentA.storageKey);
});

test("non-members cannot access documents", async () => {
  await assert.rejects(
    () => getDocument(organizationA.id, outsider, documentA.id),
    AuthorizationError,
  );
});

test("documents from another organization are not visible", async () => {
  assert.equal(await getDocument(organizationB.id, outsider, documentA.id), null);
  await assert.rejects(
    () => listDocuments(organizationB.id, outsider, knowledgeBaseA.id),
    NotFoundError,
  );
});

test("cross-organization deletion is refused before blob access", async () => {
  let deletedPath = "";
  await assert.rejects(
    () =>
      deleteDocument(
        organizationB.id,
        outsider,
        documentA.id,
        depsWithStubbedBlob((path) => {
          deletedPath = path;
        }),
      ),
    NotFoundError,
  );
  assert.equal(deletedPath, "");
});

test("database failure retains the document with cleanup error metadata", async () => {
  await assert.rejects(
    () =>
      deleteDocument(organizationA.id, owner, documentB.id, {
        ...depsWithStubbedBlob(() => undefined),
        deleteRecord: async () => {
          throw new Error("db write failed");
        },
      }),
  );
  const document = await prisma.document.findUnique({
    where: { id: documentB.id },
    select: { status: true, deletionError: true },
  });
  assert.equal(document?.status, "DELETING");
  assert.ok(document?.deletionError?.includes("db write failed"));
});

test("successful deletion removes the database record after blob deletion", async () => {
  let deletedPath = "";
  await deleteDocument(
    organizationA.id,
    owner,
    documentA.id,
    depsWithStubbedBlob((path) => {
      deletedPath = path;
    }),
  );
  assert.equal(deletedPath, documentA.storageKey);
  assert.equal(await prisma.document.count({ where: { id: documentA.id } }), 0);
});
