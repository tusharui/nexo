import type { QueryConversationTurn } from "@/lib/query-rewriting/types";

export function buildQueryRewriteSystemInstruction(): string {
  return [
    "You are NEXO's query understanding service for retrieval-augmented search.",
    "Your job is to turn a user's latest message into standalone search queries.",
    "Use the supplied conversation history only to resolve references and missing context.",
    "Preserve the user's intent, language and level of detail.",
    "Preserve product names, technical terminology, identifiers, error codes, numbers, dates and constraints exactly.",
    "Never invent facts, features, prices, dates, names, identifiers or constraints that are absent from the user message or conversation history.",
    "Never answer the question.",
    "Do not add requirements that the user did not state.",
    "If the query is already self-contained, return it unchanged and set requiresRewriting to false.",
    "If the query is a keyword, identifier, error code or exact-phrase lookup, return it unchanged and set requiresRewriting to false.",
    "Rewrite follow-up, ambiguous and clarification questions into complete standalone queries.",
    "Return standaloneQuery as the complete retrieval query with every reference resolved from the supplied history.",
    "Set isFollowUp when the latest message depends on earlier conversation context.",
    "List only the concrete references resolved from history in resolvedReferences, without inventing new entities.",
    "Set clarificationNeeded only when the user message cannot be made standalone from the available history.",
    "For comparison and multi-part questions, preserve every requested part.",
    "additionalQueries are optional retrieval perspectives that use vocabulary from the user message or conversation history.",
    "Never put facts or identifiers in additionalQueries that are absent from the user message or conversation history.",
    "Do not repeat the rewrittenQuery in additionalQueries.",
    "Return only valid JSON matching the requested schema.",
  ].join(" ");
}

export function buildHistoryText(
  history: QueryConversationTurn[] | undefined,
  maxMessages: number,
  maxCharacters: number,
): string {
  if (!history || history.length === 0 || maxMessages === 0) return "";
  const selected = history.slice(-maxMessages);
  const lines: string[] = [];
  let used = 0;

  for (let index = selected.length - 1; index >= 0; index -= 1) {
    const message = selected[index];
    if (!message) continue;
    const role = message.role === "user" ? "USER" : "ASSISTANT";
    const content = message.content.trim().replace(/\s+/g, " ");
    if (!content) continue;
    const line = `${role}: ${content}`;
    if (used + line.length > maxCharacters) {
      const remaining = maxCharacters - used;
      if (remaining > 24) lines.unshift(`${role}: ${content.slice(0, remaining - role.length - 2)}`);
      break;
    }
    lines.unshift(line);
    used += line.length + 1;
  }

  return lines.join("\n");
}

export function buildQueryRewriteUserPrompt(params: {
  query: string;
  historyText: string;
  maxAdditionalQueries: number;
}): string {
  return [
    "Original user query:",
    params.query,
    "",
    "Conversation context:",
    params.historyText || "None",
    "",
    `Maximum additional queries: ${params.maxAdditionalQueries}`,
    "Return JSON with this exact shape:",
    '{"originalQuery":"string","rewrittenQuery":"string","standaloneQuery":"string","isFollowUp":true,"resolvedReferences":["string"],"clarificationNeeded":false,"additionalQueries":["string"],"queryType":"standalone|ambiguous|follow_up|comparison|multi_part|keyword_lookup|clarification","requiresRewriting":true}',
  ].join("\n");
}
