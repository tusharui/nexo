ALTER TABLE "DocumentChunk"
  ADD COLUMN IF NOT EXISTS "searchVector" tsvector
    GENERATED ALWAYS AS (to_tsvector('english'::regconfig, "content")) STORED,
  ADD COLUMN IF NOT EXISTS "simpleSearchVector" tsvector
    GENERATED ALWAYS AS (to_tsvector('simple'::regconfig, "content")) STORED;

CREATE INDEX IF NOT EXISTS "DocumentChunk_searchVector_idx"
  ON "DocumentChunk" USING GIN ("searchVector");
CREATE INDEX IF NOT EXISTS "DocumentChunk_simpleSearchVector_idx"
  ON "DocumentChunk" USING GIN ("simpleSearchVector");
