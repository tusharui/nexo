import { eventType, Inngest } from "inngest";
import { z } from "zod";
import {
  INGESTION_EVENT_NAME,
  type IngestionEventSender,
} from "@/lib/ingestion/outbox";

export const documentIngestEventSchema = z.object({
  documentId: z.uuid(),
  organizationId: z.uuid(),
  knowledgeBaseId: z.uuid(),
  userId: z.string().min(1),
  contentHash: z.string().max(128).nullable(),
  force: z.boolean(),
});

export const documentIngestEvent = eventType(INGESTION_EVENT_NAME, {
  schema: documentIngestEventSchema,
});

export const inngest = new Inngest({ id: "nexo" });

export const inngestIngestionSender: IngestionEventSender = {
  async send({ eventId, data }) {
    await inngest.send(
      documentIngestEvent.create(
        {
          documentId: data.documentId,
          organizationId: data.organizationId,
          knowledgeBaseId: data.knowledgeBaseId,
          userId: data.userId,
          contentHash: data.contentHash ?? null,
          force: data.force ?? false,
        },
        { id: eventId },
      ),
    );
  },
};
