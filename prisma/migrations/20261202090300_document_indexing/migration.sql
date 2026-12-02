-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "DocumentStatus" ADD VALUE 'INDEXING';
ALTER TYPE "DocumentStatus" ADD VALUE 'INDEXED';

-- AlterTable
ALTER TABLE "Document" ADD COLUMN     "indexedAt" TIMESTAMPTZ(3),
ADD COLUMN     "indexedChunks" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "indexingError" TEXT;
