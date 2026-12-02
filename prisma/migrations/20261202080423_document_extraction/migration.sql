-- AlterEnum
ALTER TYPE "DocumentStatus" ADD VALUE 'EXTRACTED';

-- AlterTable
ALTER TABLE "Document" ADD COLUMN     "processingStartedAt" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "DocumentExtraction" (
    "id" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "text" TEXT NOT NULL,
    "metadata" JSONB NOT NULL,
    "sections" JSONB NOT NULL DEFAULT '[]',
    "pageCount" INTEGER,
    "wordCount" INTEGER NOT NULL,
    "characterCount" INTEGER NOT NULL,
    "extractionMethod" VARCHAR(100) NOT NULL,
    "extractedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "DocumentExtraction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DocumentExtraction_documentId_key" ON "DocumentExtraction"("documentId");

-- CreateIndex
CREATE INDEX "DocumentExtraction_extractedAt_idx" ON "DocumentExtraction"("extractedAt");

-- AddForeignKey
ALTER TABLE "DocumentExtraction" ADD CONSTRAINT "DocumentExtraction_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;
