import { createHash } from "node:crypto";
import { resolveQueryEngineConfig } from "@/lib/query/config";
import type { GenerationResult } from "@/lib/generation/types";

export interface QueryCacheKeyInput {
  userId: string;
  organizationId: string;
  knowledgeBaseId: string;
  query: string;
  documentId?: string;
  filters?: unknown;
  topK?: number;
  retrievalMode?: string;
  model: string;
  promptVersion: string;
}

interface CacheEntry {
  key: string;
  value: GenerationResult;
  userId: string;
  organizationId: string;
  knowledgeBaseId: string;
  documentIds: string[];
  createdAt: number;
  expiresAt: number;
  lastAccessedAt: number;
}

const store = new Map<string, CacheEntry>();

const stats = {
  hits: 0,
  misses: 0,
  writes: 0,
  invalidations: 0,
};

export function buildQueryCacheKey(input: QueryCacheKeyInput): string {
  const normalized = input.query.trim().replace(/\s+/g, " ").toLocaleLowerCase();
  const payload = JSON.stringify({
    userId: input.userId,
    organizationId: input.organizationId,
    knowledgeBaseId: input.knowledgeBaseId,
    query: normalized,
    documentId: input.documentId ?? null,
    filters: input.filters ?? null,
    topK: input.topK ?? null,
    retrievalMode: input.retrievalMode ?? null,
    model: input.model,
    promptVersion: input.promptVersion,
  });
  return createHash("sha256").update(payload).digest("hex");
}

export function getCachedResult(
  key: string,
  userId: string,
): GenerationResult | undefined {
  const config = resolveQueryEngineConfig();
  if (!config.NEXO_QUERY_CACHE_ENABLED) {
    stats.misses += 1;
    return undefined;
  }
  const entry = store.get(key);
  if (!entry || entry.userId !== userId) {
    stats.misses += 1;
    return undefined;
  }
  if (entry.expiresAt <= Date.now()) {
    store.delete(key);
    stats.misses += 1;
    return undefined;
  }
  entry.lastAccessedAt = Date.now();
  stats.hits += 1;
  return entry.value;
}

export function setCachedResult(
  key: string,
  value: GenerationResult,
  input: QueryCacheKeyInput,
): void {
  const config = resolveQueryEngineConfig();
  if (!config.NEXO_QUERY_CACHE_ENABLED || value.insufficientContext) return;

  const now = Date.now();
  store.set(key, {
    key,
    value,
    userId: input.userId,
    organizationId: input.organizationId,
    knowledgeBaseId: input.knowledgeBaseId,
    documentIds: [...new Set(value.citations.map((citation) => citation.documentId))],
    createdAt: now,
    expiresAt: now + config.NEXO_QUERY_CACHE_TTL_MS,
    lastAccessedAt: now,
  });
  stats.writes += 1;
  evictOldest(config.NEXO_QUERY_CACHE_MAX_ENTRIES);
}

function evictOldest(maxEntries: number): void {
  while (store.size > maxEntries) {
    let oldestKey: string | undefined;
    let oldestTime = Number.POSITIVE_INFINITY;
    for (const entry of store.values()) {
      if (entry.lastAccessedAt < oldestTime) {
        oldestTime = entry.lastAccessedAt;
        oldestKey = entry.key;
      }
    }
    if (!oldestKey) return;
    store.delete(oldestKey);
  }
}

export function invalidateKnowledgeBase(knowledgeBaseId: string): number {
  let removed = 0;
  for (const [key, entry] of store.entries()) {
    if (entry.knowledgeBaseId === knowledgeBaseId) {
      store.delete(key);
      removed += 1;
    }
  }
  stats.invalidations += removed;
  return removed;
}

export function invalidateDocument(documentId: string): number {
  let removed = 0;
  for (const [key, entry] of store.entries()) {
    if (entry.documentIds.includes(documentId)) {
      store.delete(key);
      removed += 1;
    }
  }
  stats.invalidations += removed;
  return removed;
}

export function invalidateUser(userId: string): number {
  let removed = 0;
  for (const [key, entry] of store.entries()) {
    if (entry.userId === userId) {
      store.delete(key);
      removed += 1;
    }
  }
  stats.invalidations += removed;
  return removed;
}

export function clearQueryCache(): void {
  store.clear();
}

export function getQueryCacheStats() {
  const lookups = stats.hits + stats.misses;
  return {
    ...stats,
    size: store.size,
    hitRate: lookups === 0 ? 0 : stats.hits / lookups,
  };
}
