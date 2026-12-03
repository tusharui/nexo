import { z } from "zod";

const uuid = z.uuid();

export const organizationCreateSchema = z.object({
  name: z.string().trim().min(1).max(200),
  slug: z
    .string()
    .trim()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .max(100),
});

export const membershipCreateSchema = z.object({
  userId: z.string().min(1).max(255),
  role: z.enum(["OWNER", "ADMIN", "MEMBER"]).default("MEMBER"),
});

export const knowledgeBaseCreateSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().max(5000).nullish(),
});

export const documentCreateSchema = z.object({
  id: uuid.optional(),
  knowledgeBaseId: uuid,
  name: z.string().trim().min(1).max(512),
  originalFilename: z.string().min(1).max(512),
  mimeType: z.string().min(1).max(255),
  fileSize: z.number().int().nonnegative().transform((value) => BigInt(value)),
  storageKey: z.string().min(1).max(1024),
  storageUrl: z.string().max(2048).nullish(),
  jobId: z.string().max(255).nullish(),
  status: z
    .enum([
      "PENDING",
      "UPLOADED",
      "QUEUED",
      "RETRYING",
      "PROCESSING",
      "EXTRACTED",
      "CHUNKING",
      "CHUNKED",
      "EMBEDDING",
      "EMBEDDED",
      "INDEXING",
      "INDEXED",
      "COMPLETED",
      "FAILED",
    ])
    .optional(),
  errorMessage: z.string().max(5000).nullish(),
  totalChunks: z.number().int().nonnegative().optional(),
});

export const documentChunkCreateSchema = z.object({
  documentId: uuid,
  chunkIndex: z.number().int().nonnegative(),
  content: z.string().min(1),
  tokenCount: z.number().int().nonnegative(),
  pageNumber: z.number().int().positive().nullish(),
  metadata: z.record(z.string(), z.json()).default({}),
});

export const conversationCreateSchema = z.object({
  knowledgeBaseId: uuid,
  title: z.string().trim().min(1).max(300),
});

export const messageCreateSchema = z.object({
  conversationId: uuid,
  role: z.enum(["USER", "ASSISTANT", "SYSTEM"]),
  content: z.string().min(1),
});

export const citationCreateSchema = z.object({
  messageId: uuid,
  documentId: uuid,
  chunkId: uuid,
  pageNumber: z.number().int().positive().nullish(),
  quotedText: z.string().max(5000).nullish(),
});

export type OrganizationCreateInput = z.input<typeof organizationCreateSchema>;
export type MembershipCreateInput = z.input<typeof membershipCreateSchema>;
export type KnowledgeBaseCreateInput = z.input<typeof knowledgeBaseCreateSchema>;
export type DocumentCreateInput = z.input<typeof documentCreateSchema>;
export type DocumentChunkCreateInput = z.input<typeof documentChunkCreateSchema>;
export type ConversationCreateInput = z.input<typeof conversationCreateSchema>;
export type MessageCreateInput = z.input<typeof messageCreateSchema>;
export type CitationCreateInput = z.input<typeof citationCreateSchema>;
