import { z } from "zod";

export const groundedCitationSchema = z.object({
  source_id: z.string().min(1).max(100),
  chunk_id: z.string().min(1).max(200),
  document_id: z.string().min(1).max(200),
  page_number: z.number().int().optional(),
  quote: z.string().max(500).optional(),
});

export const groundedConflictSchema = z.object({
  summary: z.string().trim().min(1).max(500),
  source_ids: z.array(z.string().min(1).max(100)).max(20).default([]),
});

export const groundedResponseSchema = z.object({
  answer: z.string().trim().min(1),
  citations: z.array(groundedCitationSchema).default([]),
  insufficient_context: z.boolean().default(false),
  confidence: z.enum(["high", "medium", "low"]).default("medium"),
  conflicts: z.array(groundedConflictSchema).max(20).default([]),
});

export const groundedResponseJsonSchema = {
  type: "object",
  properties: {
    answer: { type: "string" },
    citations: {
      type: "array",
      items: {
        type: "object",
        properties: {
          source_id: { type: "string" },
          chunk_id: { type: "string" },
          document_id: { type: "string" },
          page_number: { type: "integer" },
          quote: { type: "string" },
        },
        required: ["source_id", "chunk_id", "document_id"],
        additionalProperties: false,
      },
    },
    insufficient_context: { type: "boolean" },
    confidence: { type: "string", enum: ["high", "medium", "low"] },
    conflicts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          summary: { type: "string" },
          source_ids: { type: "array", items: { type: "string" } },
        },
        required: ["summary", "source_ids"],
        additionalProperties: false,
      },
    },
  },
  required: ["answer", "citations", "insufficient_context", "confidence", "conflicts"],
  additionalProperties: false,
} as const;

export type GroundedResponse = z.infer<typeof groundedResponseSchema>;
