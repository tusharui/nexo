ALTER TYPE "DocumentStatus" ADD VALUE 'UPLOADED';
ALTER TYPE "DocumentStatus" ADD VALUE 'QUEUED';
ALTER TYPE "DocumentStatus" ADD VALUE 'RETRYING';

CREATE TYPE "IngestionOutboxStatus" AS ENUM ('PENDING', 'PUBLISHING', 'PUBLISHED', 'CANCELLED', 'FAILED');

ALTER TABLE "Document" ADD COLUMN "jobId" VARCHAR(255),
ADD COLUMN "contentHash" VARCHAR(128),
ADD COLUMN "processingCompletedAt" TIMESTAMPTZ(3),
ADD COLUMN "retryCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "attemptCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "failureReason" TEXT,
ADD COLUMN "nextAttemptAt" TIMESTAMPTZ(3),
ADD COLUMN "durationMs" INTEGER;

CREATE UNIQUE INDEX "Document_dedupe_key" ON "Document"("knowledgeBaseId", "uploadedBy", "contentHash");
CREATE INDEX "Document_contentHash_idx" ON "Document"("contentHash");
CREATE INDEX "Document_jobId_idx" ON "Document"("jobId");

CREATE TABLE "IngestionOutbox" (
    "id" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "eventId" VARCHAR(255) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "status" "IngestionOutboxStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "payload" JSONB NOT NULL,
    "lastError" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "publishedAt" TIMESTAMPTZ(3),
    CONSTRAINT "IngestionOutbox_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "IngestionOutbox_documentId_key" ON "IngestionOutbox"("documentId");
CREATE INDEX "IngestionOutbox_status_createdAt_idx" ON "IngestionOutbox"("status", "createdAt");

CREATE TABLE "DocumentProcessingEvent" (
    "id" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "jobId" VARCHAR(255),
    "stage" VARCHAR(64) NOT NULL,
    "status" VARCHAR(64) NOT NULL,
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "message" TEXT,
    "chunkCount" INTEGER,
    "vectorCount" INTEGER,
    "durationMs" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DocumentProcessingEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "DocumentProcessingEvent_documentId_createdAt_idx" ON "DocumentProcessingEvent"("documentId", "createdAt");

ALTER TABLE "IngestionOutbox" ADD CONSTRAINT "IngestionOutbox_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DocumentProcessingEvent" ADD CONSTRAINT "DocumentProcessingEvent_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;
