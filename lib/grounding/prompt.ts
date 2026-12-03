import { resolveGroundedPrompt } from "@/lib/prompts/registry";

export function buildGroundedSystemInstruction(version?: string): string {
  return resolveGroundedPrompt(version).system;
}

export function buildGroundedUserPrompt(params: {
  question: string;
  contextText: string;
  history?: Array<{ role: "user" | "assistant"; content: string }>;
  maxConflicts: number;
}, version?: string): string {
  return resolveGroundedPrompt(version).buildUser(params);
}
