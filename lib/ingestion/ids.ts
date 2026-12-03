import { createHash } from "node:crypto";
import { toQdrantPointId } from "@/lib/qdrant/ids";

export function hashBytes(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function buildJobId(documentId: string): string {
  return `ingest-${documentId}`;
}

export function buildIngestionEventId(
  documentId: string,
  contentHash: string | null | undefined,
): string {
  const suffix = contentHash ? contentHash.slice(0, 16) : "initial";
  return `doc-ingest-${documentId}-${suffix}`;
}

export function toStableChunkId(
  documentId: string,
  chunkIndex: number,
  content: string,
): string {
  const digest = createHash("sha256")
    .update(`${documentId}:${chunkIndex}:${content}`)
    .digest()
    .subarray(0, 16);
  const bytes = Buffer.from(digest);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function toStablePointId(chunkId: string): string {
  return toQdrantPointId(chunkId);
}
