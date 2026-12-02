import { z } from "zod";

export const uploadAuthorizeSchema = z.object({
  organizationId: z.uuid(),
  knowledgeBaseId: z.uuid(),
  filename: z.string().min(1).max(255),
  mimeType: z.string().max(255),
  size: z.number().int(),
});

export const organizationQuerySchema = z.object({
  organizationId: z.uuid(),
});

export const documentsQuerySchema = z.object({
  organizationId: z.uuid(),
  knowledgeBaseId: z.uuid(),
});

export const documentIdParamSchema = z.uuid();

export const knowledgeBaseCreateSchema = z.object({
  organizationId: z.uuid(),
  name: z.string().trim().min(1).max(200),
  description: z.string().max(5000).nullish(),
});

export const blobClientPayloadSchema = z.object({
  documentId: z.uuid(),
});
