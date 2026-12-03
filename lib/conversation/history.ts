import { prisma } from "@/lib/db";
import { requireMembership } from "@/lib/db/access";
import { resolveConversationMemoryConfig } from "@/lib/conversation/config";
import type {
  ConversationContext,
  ConversationHistoryDeps,
  ConversationHistoryInput,
  ConversationTurn,
} from "@/lib/conversation/types";

const defaultDeps: ConversationHistoryDeps = {
  requireMembership: (organizationId, userId) => requireMembership(organizationId, userId),
  findConversation: async (organizationId, userId, conversationId) =>
    prisma.conversation.findFirst({
      where: { id: conversationId, organizationId, userId },
      select: { id: true, knowledgeBaseId: true, title: true },
    }),
  findMessages: async ({ conversationId, excludeMessageId, limit }) =>
    prisma.message.findMany({
      where: {
        conversationId,
        ...(excludeMessageId ? { id: { not: excludeMessageId } } : {}),
      },
      select: { id: true, role: true, content: true },
      orderBy: { createdAt: "desc" },
      take: limit,
    }),
};

function normalizeRole(role: string): ConversationTurn["role"] | null {
  if (role === "USER" || role === "user") return "user";
  if (role === "ASSISTANT" || role === "assistant") return "assistant";
  return null;
}

export async function loadConversationHistory(
  input: ConversationHistoryInput,
  overrides: Partial<ConversationHistoryDeps> = {},
): Promise<ConversationContext | null> {
  const deps: ConversationHistoryDeps = { ...defaultDeps, ...overrides };
  const config = resolveConversationMemoryConfig(input.config);

  await deps.requireMembership(input.organizationId, input.userId);

  const conversation = await deps.findConversation(
    input.organizationId,
    input.userId,
    input.conversationId,
  );
  if (!conversation) return null;

  if (!config.enabled || config.maxHistoryMessages === 0) {
    return {
      conversationId: conversation.id,
      organizationId: input.organizationId,
      userId: input.userId,
      knowledgeBaseId: conversation.knowledgeBaseId,
      title: conversation.title,
      messages: [],
      truncated: false,
      totalMessages: 0,
    };
  }

  const fetched = await deps.findMessages({
    conversationId: conversation.id,
    ...(input.excludeMessageId ? { excludeMessageId: input.excludeMessageId } : {}),
    limit: config.maxHistoryMessages,
  });

  const selected: ConversationTurn[] = [];
  let used = 0;
  let truncated = false;
  let validCount = 0;

  for (let index = 0; index < fetched.length; index += 1) {
    const message = fetched[index]!;
    const role = normalizeRole(message.role);
    const content = message.content.trim().replace(/\s+/g, " ");
    if (!role || !content) continue;
    validCount += 1;
    const line = `${role}: ${content}`;
    if (used + line.length > config.maxHistoryCharacters) {
      truncated = true;
      break;
    }
    selected.unshift({ role, content });
    used += line.length + 1;
  }

  truncated = truncated || validCount > selected.length;

  return {
    conversationId: conversation.id,
    organizationId: input.organizationId,
    userId: input.userId,
    knowledgeBaseId: conversation.knowledgeBaseId,
    title: conversation.title,
    messages: selected,
    truncated,
    totalMessages: fetched.length,
  };
}
