import { z } from "zod";

export const modelCitationSchema = z.object({
  source_id: z.string().min(1),
  chunk_id: z.string().min(1),
  document_id: z.string().min(1),
  page_number: z.number().int().optional(),
  quote: z.string().max(500).optional(),
});

export const modelResponseSchema = z.object({
  answer: z.string().min(1),
  citations: z.array(modelCitationSchema).default([]),
  insufficient_context: z.boolean().default(false),
});

export type ModelResponse = z.infer<typeof modelResponseSchema>;
export type ModelCitation = z.infer<typeof modelCitationSchema>;
