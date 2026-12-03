import { prisma } from "@/lib/db";
import { createCitation, createMessage } from "@/lib/db/access";
import type { GenerationResult } from "@/lib/generation/types";

export interface PersistQueryInput {
  organizationId: string;
  userId: string;
  conversationId: string;
  query: string;
  result: GenerationResult;
  persistUserMessage?: boolean;
}

export interface PersistedQuery {
  userMessageId: string | null;
  assistantMessageId: string;
  citations: Array<{ id: string; documentId: string; chunkId: string }>;
}

export async function persistQueryExchange(
  input: PersistQueryInput,
): Promise<PersistedQuery> {
  const answer = input.result.answer.trim();
  if (answer.length === 0) {
    throw new Error("Incomplete generation was not persisted");
  }

  const userMessageId =
    input.persistUserMessage === false
      ? null
      : (
          await createMessage(input.organizationId, input.userId, {
            conversationId: input.conversationId,
            role: "USER",
            content: input.query,
          })
        ).id;

  const assistant = await createMessage(input.organizationId, input.userId, {
    conversationId: input.conversationId,
    role: "ASSISTANT",
    content: answer,
  });

  const citations: PersistedQuery["citations"] = [];
  for (const citation of input.result.citations) {
    try {
      const created = await createCitation(input.organizationId, input.userId, {
        messageId: assistant.id,
        documentId: citation.documentId,
        chunkId: citation.chunkId,
        pageNumber: citation.pageNumber ?? null,
        quotedText: citation.quote ?? null,
      });
      citations.push({
        id: created.id,
        documentId: created.documentId,
        chunkId: created.chunkId,
      });
    } catch {
      continue;
    }
  }

  const conversation = await prisma.conversation.findFirst({
    where: {
      id: input.conversationId,
      organizationId: input.organizationId,
      userId: input.userId,
      title: "New conversation",
    },
    select: { id: true },
  });
  if (conversation) {
    await prisma.conversation.update({
      where: { id: conversation.id },
      data: { title: input.query.slice(0, 80) },
    });
  }

  return {
    userMessageId,
    assistantMessageId: assistant.id,
    citations,
  };
}
