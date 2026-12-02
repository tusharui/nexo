-- Phase 2.1: Hybrid search (PostgreSQL full-text search support).
-- Additive only: existing rows are backfilled by PostgreSQL when the stored
-- generated columns are added. No chunk content is duplicated or rewritten by
-- the application, and no existing index or constraint is modified.

ALTER TABLE "DocumentChunk"
  ADD COLUMN IF NOT EXISTS "searchVector" tsvector
    GENERATED ALWAYS AS (to_tsvector('english'::regconfig, "content")) STORED,
  ADD COLUMN IF NOT EXISTS "simpleSearchVector" tsvector
    GENERATED ALWAYS AS (to_tsvector('simple'::regconfig, "content")) STORED;

-- GIN indexes keep keyword retrieval bounded by the requested top-K instead of
-- scanning every chunk. The "simple" vector preserves exact technical terms,
-- product names, identifiers and error codes without English stemming.
CREATE INDEX IF NOT EXISTS "DocumentChunk_searchVector_idx"
  ON "DocumentChunk" USING GIN ("searchVector");
CREATE INDEX IF NOT EXISTS "DocumentChunk_simpleSearchVector_idx"
  ON "DocumentChunk" USING GIN ("simpleSearchVector");
