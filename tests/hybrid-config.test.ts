import assert from "node:assert/strict";
import { test } from "node:test";
import {
  defaultHybridRetrievalConfig,
  hybridRetrievalConfigSchema,
  resolveHybridRetrievalConfig,
} from "@/lib/retrieval/config";

test("uses production-friendly hybrid defaults", () => {
  const config = resolveHybridRetrievalConfig();
  assert.equal(config.mode, "hybrid");
  assert.equal(config.denseTopK, 5);
  assert.equal(config.keywordTopK, 10);
  assert.equal(config.finalTopK, 5);
  assert.equal(config.rrfConstant, 60);
  assert.equal(config.denseEnabled, true);
  assert.equal(config.keywordEnabled, true);
  assert.equal(config.language, "english");
  assert.equal(config.maxQueryLength, 1000);
});

test("applies validated overrides", () => {
  const config = resolveHybridRetrievalConfig({
    mode: "keyword",
    keywordTopK: 25,
    finalTopK: 8,
    rrfConstant: 100,
    language: "simple",
    denseEnabled: false,
  });
  assert.equal(config.mode, "keyword");
  assert.equal(config.keywordTopK, 25);
  assert.equal(config.finalTopK, 8);
  assert.equal(config.rrfConstant, 100);
  assert.equal(config.language, "simple");
  assert.equal(config.denseEnabled, false);
});

test("rejects invalid modes, languages and limits", () => {
  assert.throws(() => hybridRetrievalConfigSchema.parse({ ...defaultHybridRetrievalConfig, mode: "bm25" }));
  assert.throws(() => hybridRetrievalConfigSchema.parse({ ...defaultHybridRetrievalConfig, language: "klingon" }));
  assert.throws(() => hybridRetrievalConfigSchema.parse({ ...defaultHybridRetrievalConfig, rrfConstant: 0 }));
  assert.throws(() => hybridRetrievalConfigSchema.parse({ ...defaultHybridRetrievalConfig, finalTopK: 101 }));
  assert.throws(() =>
    hybridRetrievalConfigSchema.parse({
      ...defaultHybridRetrievalConfig,
      denseTopK: 1,
      keywordTopK: 1,
      finalTopK: 5,
    }),
  );
});
