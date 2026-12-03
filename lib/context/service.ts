import { resolveContextConfig } from "@/lib/context/config";
import { sanitizeEvidenceText } from "@/lib/security/prompt-injection";
import type {
  ContextConfig,
  ContextDiagnostics,
  ContextExclusion,
  ContextInput,
  ContextResult,
  ContextSource,
  ContextTokenUsage,
} from "@/lib/context/types";
import type { ConversationTurn } from "@/lib/conversation/types";
import type { RetrievedChunk } from "@/lib/retrieval/types";

const SYSTEM_CHARACTER_RESERVE = 480;

export function estimateContextTokens(text: string, config: ContextConfig): number {
  return Math.max(1, Math.ceil(text.length / config.charsPerToken));
}

function normalizeOverlapText(value: string): string {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

function hasContentOverlap(first: string, second: string): boolean {
  const left = normalizeOverlapText(first);
  const right = normalizeOverlapText(second);
  if (left.length === 0 || right.length === 0) return false;
  if (left.includes(right) || right.includes(left)) return true;

  const window = Math.min(400, left.length, right.length);
  if (window < 80) return false;
  const leftTail = left.slice(-window);
  const rightHead = right.slice(0, window);
  const rightTail = right.slice(-window);
  const leftHead = left.slice(0, window);
  for (let length = window; length >= 80; length -= 1) {
    if (leftTail.endsWith(rightHead.slice(0, length))) return true;
    if (rightTail.endsWith(leftHead.slice(0, length))) return true;
  }
  return false;
}

function priority(chunk: RetrievedChunk): number {
  return chunk.mmr?.rank ?? chunk.rerank?.rank ?? chunk.originalRank ?? Number.MAX_SAFE_INTEGER;
}

function selectHistory(
  history: ConversationTurn[],
  config: ContextConfig,
): { history: ConversationTurn[]; tokens: number; truncated: boolean } {
  if (config.maxHistoryMessages === 0 || config.maxHistoryTokens === 0) {
    return { history: [], tokens: 0, truncated: history.length > 0 };
  }

  const selected: ConversationTurn[] = [];
  let used = 0;
  let truncated = false;

  for (let index = history.length - 1; index >= 0; index -= 1) {
    const message = history[index];
    if (!message) continue;
    if (selected.length >= config.maxHistoryMessages) {
      truncated = true;
      break;
    }
    const lineTokens = estimateContextTokens(
      `${message.role}: ${message.content}`,
      config,
    );
    if (used + lineTokens > config.maxHistoryTokens) {
      truncated = true;
      break;
    }
    selected.unshift(message);
    used += lineTokens;
  }

  return { history: selected, tokens: used, truncated };
}

function buildBlock(source: ContextSource): string {
  const marker = source.evidenceId.replace(/^E/, "");
  return [
    `[${source.sourceId}]`,
    `Evidence: ${source.evidenceId}`,
    `Citation: [${marker}]`,
    `Document: ${source.documentName}`,
    `Document ID: ${source.documentId}`,
    source.pageNumber !== undefined ? `Page: ${source.pageNumber}` : null,
    `Chunk ID: ${source.chunkId}`,
    "Content:",
    sanitizeEvidenceText(source.content),
  ]
    .filter((line): line is string => line !== null)
    .join("\n");
}

export function prepareGenerationContext(input: ContextInput): ContextResult {
  const started = Date.now();
  let config: ContextConfig;
  try {
    config = resolveContextConfig(input.config);
  } catch {
    config = resolveContextConfig({ enabled: false });
  }

  const candidateCount = input.chunks.length;
  const seen = new Set<string>();
  const deduplicated: RetrievedChunk[] = [];
  const excluded: ContextExclusion[] = [];

  for (const chunk of input.chunks) {
    if (!chunk.chunkId || seen.has(chunk.chunkId)) {
      excluded.push({ chunkId: chunk.chunkId, reason: "duplicate" });
      continue;
    }
    seen.add(chunk.chunkId);
    deduplicated.push(chunk);
  }

  deduplicated.sort(
    (a, b) => priority(a) - priority(b) || b.score - a.score || a.chunkId.localeCompare(b.chunkId),
  );

  const selectedHistory = selectHistory(input.history ?? [], config);
  const systemTokens = estimateContextTokens(" ".repeat(SYSTEM_CHARACTER_RESERVE), config);
  const queryTokens = estimateContextTokens(
    input.contextualizedQuery || input.question || "",
    config,
  );
  const availableEvidenceTokens = Math.max(
    0,
    Math.min(
      config.maxEvidenceTokens,
      config.maxPromptTokens -
        systemTokens -
        queryTokens -
        selectedHistory.tokens -
        config.maxOutputTokens,
    ),
  );

  const sources: ContextSource[] = [];
  const blocks: string[] = [];
  let evidenceTokens = 0;
  let contextCharacters = 0;
  let truncated = selectedHistory.truncated;

  for (const chunk of deduplicated) {
    if (chunk.content.trim().length === 0) {
      excluded.push({ chunkId: chunk.chunkId, reason: "empty" });
      continue;
    }
    if (sources.length >= config.maxEvidenceChunks) {
      excluded.push({ chunkId: chunk.chunkId, reason: "max_chunks" });
      truncated = true;
      continue;
    }
    if (
      config.enabled &&
      sources.some((source) => hasContentOverlap(source.content, chunk.content))
    ) {
      excluded.push({ chunkId: chunk.chunkId, reason: "overlap" });
      continue;
    }

    const sourceId = `SOURCE_${sources.length + 1}`;
    const source: ContextSource = {
      sourceId,
      evidenceId: `E${sources.length + 1}`,
      chunkId: chunk.chunkId,
      documentId: chunk.documentId,
      documentName: chunk.documentName,
      content: chunk.content,
      ...(chunk.metadata.pageNumber !== undefined
        ? { pageNumber: chunk.metadata.pageNumber }
        : {}),
      ...(chunk.metadata.sectionHeading !== undefined
        ? { sectionHeading: chunk.metadata.sectionHeading }
        : {}),
      score: chunk.score,
      tokenEstimate: estimateContextTokens(chunk.content, config),
    };
    const block = buildBlock(source);
    const blockTokens = estimateContextTokens(block, config);

    if (
      evidenceTokens + blockTokens > availableEvidenceTokens ||
      contextCharacters + block.length > config.maxContextCharacters
    ) {
      excluded.push({ chunkId: chunk.chunkId, reason: "token_budget" });
      truncated = true;
      continue;
    }

    sources.push(source);
    blocks.push(block);
    evidenceTokens += blockTokens;
    contextCharacters += block.length + 2;
  }

  const tokenUsage: ContextTokenUsage = {
    estimated: true,
    promptTokens:
      systemTokens + queryTokens + selectedHistory.tokens + evidenceTokens + config.maxOutputTokens,
    systemTokens,
    queryTokens,
    historyTokens: selectedHistory.tokens,
    evidenceTokens,
    outputTokens: config.maxOutputTokens,
  };

  const diagnostics: ContextDiagnostics = {
    enabled: config.enabled,
    candidateCount,
    deduplicatedCount: deduplicated.length,
    selectedCount: sources.length,
    excluded,
    historyCount: selectedHistory.history.length,
    truncated,
    durationMs: Date.now() - started,
  };

  return {
    sources,
    history: selectedHistory.history,
    contextText: blocks.join("\n\n"),
    tokenUsage,
    diagnostics,
  };
}
