import { z } from "zod";
import type { ConversationMemoryConfig } from "@/lib/conversation/types";

export const conversationMemoryConfigSchema = z.object({
  enabled: z.boolean(),
  maxHistoryMessages: z.number().int().nonnegative().max(50),
  maxHistoryCharacters: z.number().int().positive().max(50_000),
});

function envBool(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  return raw !== "false" && raw !== "0";
}

function envInt(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

export const defaultConversationMemoryConfig: ConversationMemoryConfig = {
  enabled: envBool("NEXO_CONVERSATION_MEMORY_ENABLED", true),
  maxHistoryMessages: envInt("NEXO_CONVERSATION_MAX_MESSAGES", 8, 0, 50),
  maxHistoryCharacters: envInt("NEXO_CONVERSATION_MAX_CHARACTERS", 6000, 200, 50_000),
};

export function resolveConversationMemoryConfig(
  overrides: Partial<ConversationMemoryConfig> = {},
): ConversationMemoryConfig {
  return conversationMemoryConfigSchema.parse({
    ...defaultConversationMemoryConfig,
    ...overrides,
  });
}
