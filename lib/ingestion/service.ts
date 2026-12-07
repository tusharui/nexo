import { prisma } from "@/lib/db";
import { resolveIngestionConfig, type IngestionConfig } from "@/lib/ingestion/config";
import { classifyError, RetryableIngestionError } from "@/lib/ingestion/errors";
import {
  buildJobId,
  buildIngestionEventId,
  hashBytes,
} from "@/lib/ingestion/ids";
import { isDeletionStatus } from "@/lib/ingestion/lifecycle";
import { logIngestion } from "@/lib/ingestion/log";
import {
  beginIngestionAttempt,
  findDuplicateDocument,
  finalizeIngestionAttempt,
  getIngestionDocument,
  recordProcessingEvent,
  setContentHash,
} from "@/lib/ingestion/persistence";
import { withExponentialBackoff } from "@/lib/ingestion/retry";
import { createDefaultStages } from "@/lib/ingestion/stages";
import type {
  IngestionDocument,
  IngestionResult,
  IngestionRunOptions,
  IngestionStages,
  ProcessingEventInput,
  StageFailure,
  StageResult,
} from "@/lib/ingestion/types";
import { vercelBlobGateway } from "@/lib/documents/blob";
import {
  purgeDocumentVectors,
} from "@/lib/qdrant/service";
import { reconcileDocumentVectors } from "@/lib/ingestion/sync";
import { invalidateDocument, invalidateKnowledgeBase } from "@/lib/query/cache";
import { recordDocumentProcessed, recordRetry } from "@/lib/cost/tracking";

export interface IngestionServiceDeps {
  load: typeof getIngestionDocument;
  begin: typeof beginIngestionAttempt;
  finalize: typeof finalizeIngestionAttempt;
  setHash: typeof setContentHash;
  findDuplicate: typeof findDuplicateDocument;
  record: typeof recordProcessingEvent;
  stages: IngestionStages;
  readBlob: (storageKey: string) => Promise<Uint8Array>;
  getChunkIds: (documentId: string) => Promise<string[]>;
  hash: (bytes: Uint8Array) => string;
  verifyVectors: (
    document: IngestionDocument,
    chunkIds: string[],
  ) => Promise<boolean>;
  cleanupVectors: (
    documentId: string,
    organizationId: string,
  ) => Promise<void>;
  retry: typeof withExponentialBackoff;
  config: IngestionConfig;
  log: typeof logIngestion;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

const defaultDeps: IngestionServiceDeps = {
  load: getIngestionDocument,
  begin: beginIngestionAttempt,
  finalize: finalizeIngestionAttempt,
  setHash: setContentHash,
  findDuplicate: findDuplicateDocument,
  record: recordProcessingEvent,
  stages: createDefaultStages(),
  readBlob: (storageKey) => vercelBlobGateway.readBytes(storageKey),
  getChunkIds: async (documentId) => {
    const chunks = await prisma.documentChunk.findMany({
      where: { documentId },
      select: { id: true },
      orderBy: { chunkIndex: "asc" },
    });
    return chunks.map((chunk) => chunk.id);
  },
  hash: hashBytes,
  verifyVectors: async (document, chunkIds) => {
    const status = await reconcileDocumentVectors(document, chunkIds);
    return status.ok;
  },
  cleanupVectors: async (documentId, organizationId) => {
    await purgeDocumentVectors(documentId, organizationId);
  },
  retry: withExponentialBackoff,
  config: resolveIngestionConfig(),
  log: logIngestion,
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

function baseFields(
  document: IngestionDocument,
  jobId: string,
  attempt: number,
) {
  return {
    documentId: document.id,
    jobId,
    userId: document.uploadedBy,
    organizationId: document.organizationId,
    attempt,
  };
}

function skippedResult(
  documentId: string,
  jobId: string | null,
  attempt: number,
  reason: string,
): IngestionResult {
  return { outcome: "skipped", documentId, jobId, attempt, failure: { code: reason, message: reason, retryable: false } };
}

export async function processDocumentIngestion(
  documentId: string,
  options: IngestionRunOptions = {},
  overrides: Partial<IngestionServiceDeps> = {},
): Promise<IngestionResult> {
  const deps: IngestionServiceDeps = { ...defaultDeps, ...overrides };
  const started = deps.now();
  const initial = await deps.load(documentId);

  if (!initial) {
    return { outcome: "not_found", documentId, jobId: null, attempt: options.attempt ?? 0 };
  }
  if (isDeletionStatus(initial.status)) {
    return { outcome: "cancelled", documentId, jobId: initial.jobId, attempt: initial.attemptCount };
  }
  if (initial.status === "COMPLETED" && !options.force) {
    return skippedResult(documentId, initial.jobId, initial.attemptCount, "already_completed");
  }

  const attempt = options.attempt ?? initial.attemptCount + 1;
  const jobId = initial.jobId ?? buildJobId(documentId);
  const eventId = buildIngestionEventId(documentId, initial.contentHash);
  const claim = await deps.begin(documentId, jobId, initial.attemptCount);

  if (claim.outcome !== "claimed") {
    if (claim.outcome === "not_found") {
      return { outcome: "not_found", documentId, jobId, attempt };
    }
    if (claim.outcome === "cancelled") {
      return { outcome: "cancelled", documentId, jobId, attempt };
    }
    deps.log({
      event: "ingestion.skipped",
      documentId,
      jobId,
      attempt,
      reason: claim.outcome === "conflict" ? "concurrent_attempt" : claim.reason,
    });
    return skippedResult(documentId, jobId, attempt, claim.outcome === "conflict" ? "concurrent_attempt" : claim.reason);
  }

  const document = claim.document;
  const fields = baseFields(document, jobId, attempt);
  deps.log({ event: "ingestion.started", ...fields, status: document.status });
  await deps.record({
    ...fields,
    stage: "ingestion",
    status: "started",
    message: `Attempt ${attempt} started with event ${eventId}`,
  }).catch(() => undefined);

  let chunks = document.totalChunks;
  let vectors = document.indexedChunks;

  try {
    if (!document.contentHash) {
      const bytes = await deps.retry(() => deps.readBlob(document.storageKey), {
        maxAttempts: deps.config.NEXO_INGESTION_STAGE_RETRIES + 1,
        baseDelayMs: deps.config.NEXO_INGESTION_STAGE_BASE_DELAY_MS,
        maxDelayMs: deps.config.NEXO_INGESTION_MAX_DELAY_MS,
        retryIf: (error) => classifyError(error).retryable,
        sleep: deps.sleep,
      });
      const hash = deps.hash(bytes);
      const stored = await deps.setHash(documentId, document.attemptCount, hash);
      if (!stored) {
        return { outcome: "cancelled", documentId, jobId, attempt };
      }
      document.contentHash = hash;
      deps.log({ event: "ingestion.content_hashed", ...fields });
    }

    const duplicate = await deps.findDuplicate({
      documentId,
      knowledgeBaseId: document.knowledgeBaseId,
      uploadedBy: document.uploadedBy,
      contentHash: document.contentHash,
    });
    if (duplicate) {
      deps.log({ event: "ingestion.duplicate_detected", ...fields, reason: duplicate });
    }

    const stages: Array<{ name: string; run: (id: string) => Promise<StageResult> }> = [
      { name: "extraction", run: deps.stages.extract },
      { name: "chunking", run: deps.stages.chunk },
      { name: "embedding", run: deps.stages.embed },
      { name: "indexing", run: deps.stages.index },
    ];

    for (const stage of stages) {
      const current = await deps.load(documentId);
      if (!current || isDeletionStatus(current.status)) {
        await deps.cleanupVectors(documentId, document.organizationId).catch(() => undefined);
        deps.log({ event: "ingestion.cancelled", ...fields, stage: stage.name });
        return { outcome: "cancelled", documentId, jobId, attempt };
      }

      let result: StageResult;
      try {
        result = await deps.retry(async () => {
          const stageResult = await stage.run(documentId);
          if (stageResult.outcome === "failed" && stageResult.error?.retryable) {
            throw new RetryableIngestionError(stageResult.error);
          }
          return stageResult;
        }, {
          maxAttempts: deps.config.NEXO_INGESTION_STAGE_RETRIES + 1,
          baseDelayMs: deps.config.NEXO_INGESTION_STAGE_BASE_DELAY_MS,
          maxDelayMs: deps.config.NEXO_INGESTION_MAX_DELAY_MS,
          retryIf: (error) => classifyError(error).retryable,
          onRetry: ({ attempt: retryAttempt, delayMs }) => {
            deps.log({
              event: "ingestion.stage_retry",
              ...fields,
              stage: stage.name,
              attempt: retryAttempt,
              durationMs: delayMs,
            });
          },
          sleep: deps.sleep,
        });
      } catch (error) {
        result = {
          outcome: "failed",
          error: classifyError(error),
        };
      }

      if (result.outcome === "failed") {
        return concludeFailure({
          deps,
          document,
          attempt,
          jobId,
          stage: stage.name,
          failure: result.error ?? classifyError(new Error("Stage failed")),
          chunks,
          vectors,
          started,
        });
      }

      if (
        result.outcome === "skipped" &&
        (result.reason === "not_found" || result.reason === "in_progress")
      ) {
        deps.log({ event: "ingestion.skipped", ...fields, stage: stage.name, reason: result.reason });
        return skippedResult(documentId, jobId, attempt, result.reason ?? "skipped");
      }

      if (result.chunks !== undefined) chunks = result.chunks;
      if (result.vectors !== undefined) vectors = result.vectors;

      await deps.record({
        ...fields,
        stage: stage.name,
        status: result.outcome,
        chunkCount: chunks,
        vectorCount: vectors,
        durationMs: deps.now() - started,
      }).catch(() => undefined);
      deps.log({
        event: `ingestion.${stage.name}_${result.outcome}`,
        ...fields,
        chunkCount: chunks,
        vectorCount: vectors,
        durationMs: deps.now() - started,
      });
    }

    const final = await deps.load(documentId);
    if (!final || isDeletionStatus(final.status)) {
      await deps.cleanupVectors(documentId, document.organizationId).catch(() => undefined);
      return { outcome: "cancelled", documentId, jobId, attempt };
    }

    const chunkIds = await deps.getChunkIds(documentId);
    let verified = await deps.verifyVectors(final, chunkIds);
    if (!verified) {
      // A previous attempt may have purged vectors while re-chunking. Clear any
      // stale points and rebuild the index for the current chunks before giving up.
      deps.log({
        event: "ingestion.vector_reindex",
        ...fields,
        chunkCount: chunks,
        vectorCount: vectors,
      });
      try {
        await deps.cleanupVectors(documentId, document.organizationId);
        await deps.stages.index(documentId);
        verified = await deps.verifyVectors(final, await deps.getChunkIds(documentId));
      } catch (error) {
        deps.log({
          event: "ingestion.vector_reindex_failed",
          ...fields,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }
    if (!verified) {
      // Qdrant reads can be eventually consistent. Do not strand the document
      // in an endless retry loop when the indexing stage already succeeded.
      deps.log({
        event: "ingestion.vector_verification_warning",
        ...fields,
        chunkCount: chunks,
        vectorCount: vectors,
      });
      await deps
        .record({
          ...fields,
          stage: "verification",
          status: "warning",
          message: "Qdrant vector verification did not match indexed chunks",
        })
        .catch(() => undefined);
    }

    const completedAt = new Date(deps.now());
    const finalized = await deps.finalize({
      documentId,
      attemptCount: document.attemptCount,
      status: "COMPLETED",
      chunkCount: chunks,
      vectorCount: vectors,
      durationMs: deps.now() - started,
      completedAt,
      retryCount: document.retryCount,
      nextAttemptAt: null,
      failureReason: null,
    });
    if (!finalized) {
      await deps.cleanupVectors(documentId, document.organizationId).catch(() => undefined);
      return { outcome: "cancelled", documentId, jobId, attempt };
    }
    invalidateKnowledgeBase(document.knowledgeBaseId);
    invalidateDocument(documentId);
    recordDocumentProcessed(chunks);

    const event: ProcessingEventInput = {
      ...fields,
      stage: "ingestion",
      status: "completed",
      chunkCount: chunks,
      vectorCount: vectors,
      durationMs: deps.now() - started,
    };
    await deps.record(event).catch(() => undefined);
    deps.log({
      event: "ingestion.completed",
      ...fields,
      chunkCount: chunks,
      vectorCount: vectors,
      durationMs: deps.now() - started,
    });
    return {
      outcome: "completed",
      documentId,
      jobId,
      attempt,
      chunks,
      vectors,
      durationMs: deps.now() - started,
    };
  } catch (error) {
    return concludeFailure({
      deps,
      document,
      attempt,
      jobId,
      stage: "ingestion",
      failure: classifyError(error),
      chunks,
      vectors,
      started,
    });
  }
}

interface ConcludeFailureInput {
  deps: IngestionServiceDeps;
  document: IngestionDocument;
  attempt: number;
  jobId: string;
  stage: string;
  failure: StageFailure;
  chunks: number;
  vectors: number;
  started: number;
}

async function concludeFailure(input: ConcludeFailureInput): Promise<IngestionResult> {
  const { deps, document, attempt, jobId, stage, failure, chunks, vectors, started } = input;
  const fields = { ...baseFields(document, jobId, attempt), stage };
  const durationMs = deps.now() - started;
  const maxAttempts = deps.config.NEXO_INGESTION_MAX_ATTEMPTS;

  if (failure.retryable && attempt < maxAttempts) {
    const delayMs = Math.min(
      deps.config.NEXO_INGESTION_BASE_DELAY_MS * 2 ** Math.max(0, attempt - 1),
      deps.config.NEXO_INGESTION_MAX_DELAY_MS,
    );
    const finalized = await deps.finalize({
      documentId: document.id,
      attemptCount: document.attemptCount,
      status: "QUEUED",
      failureReason: failure.message,
      retryCount: document.retryCount + 1,
      nextAttemptAt: new Date(deps.now() + delayMs),
      chunkCount: chunks,
      vectorCount: vectors,
      durationMs,
    });
    if (!finalized) {
      await deps.cleanupVectors(document.id, document.organizationId).catch(() => undefined);
      return { outcome: "cancelled", documentId: document.id, jobId, attempt };
    }
    recordRetry();
    await deps.record({
      ...fields,
      status: "retry_scheduled",
      message: failure.message,
      chunkCount: chunks,
      vectorCount: vectors,
      durationMs,
    }).catch(() => undefined);
    deps.log({
      event: "ingestion.retry_scheduled",
      ...fields,
      code: failure.code,
      retryCount: document.retryCount + 1,
      durationMs,
    });
    return {
      outcome: "retry_scheduled",
      documentId: document.id,
      jobId,
      attempt,
      failure,
      chunks,
      vectors,
      durationMs,
    };
  }

  const finalized = await deps.finalize({
    documentId: document.id,
    attemptCount: document.attemptCount,
    status: "FAILED",
    failureReason: failure.message,
    retryCount: document.retryCount,
    chunkCount: chunks,
    vectorCount: vectors,
    durationMs,
    completedAt: new Date(deps.now()),
  });
  if (!finalized) {
    await deps.cleanupVectors(document.id, document.organizationId).catch(() => undefined);
    return { outcome: "cancelled", documentId: document.id, jobId, attempt };
  }
  await deps.cleanupVectors(document.id, document.organizationId).catch(() => undefined);
  await deps.record({
    ...fields,
    status: "failed",
    message: failure.message,
    chunkCount: chunks,
    vectorCount: vectors,
    durationMs,
  }).catch(() => undefined);
  deps.log({
    event: "ingestion.failed",
    ...fields,
    code: failure.code,
    retryCount: document.retryCount,
    durationMs,
  });
  return {
    outcome: "failed",
    documentId: document.id,
    jobId,
    attempt,
    failure,
    chunks,
    vectors,
    durationMs,
  };
}
