import "dotenv/config";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  listPromptVersions,
  resolveGroundedPrompt,
  resolvePromptTemplate,
  resolvePromptVersion,
} from "@/lib/prompts/registry";
import { buildGroundedSystemInstruction, buildGroundedUserPrompt } from "@/lib/grounding/prompt";

const original = process.env.NEXO_PROMPT_VERSION;

afterEach(() => {
  if (original === undefined) delete process.env.NEXO_PROMPT_VERSION;
  else process.env.NEXO_PROMPT_VERSION = original;
});

const params = {
  question: "What is hybrid search?",
  contextText: "[SOURCE_1]\nDocument ID: doc-1\nContent: Hybrid search combines retrieval.",
  maxConflicts: 3,
};

test("registers versioned prompt templates", () => {
  const versions = listPromptVersions();
  assert.ok(versions.some((entry) => entry.id === "grounded.v1"));
  assert.ok(versions.some((entry) => entry.id === "grounded.v2"));
  assert.ok(versions.some((entry) => entry.id === "qa.v1"));
  assert.ok(versions.some((entry) => entry.id === "conversation.v1"));
  assert.ok(versions.some((entry) => entry.id === "insufficient.v1"));
  assert.ok(versions.some((entry) => entry.id === "summarize.v1"));
});

test("resolves the configured prompt version", () => {
  delete process.env.NEXO_PROMPT_VERSION;
  assert.equal(resolvePromptVersion(), "v1");
  process.env.NEXO_PROMPT_VERSION = "v2";
  assert.equal(resolvePromptTemplate("grounded").version, "v2");
});

test("grounded v2 exposes document identifiers and citation markers", () => {
  const v1 = resolveGroundedPrompt("v1");
  const v2 = resolveGroundedPrompt("v2");
  assert.notEqual(v1.id, v2.id);
  assert.match(v2.system, /Copy source_id, chunk_id and document_id exactly/);
  assert.match(v2.buildUser(params), /\[1\] style markers/);
  assert.doesNotMatch(v1.buildUser(params), /\[1\] style markers/);
});

test("grounding builders honor the selected version", () => {
  process.env.NEXO_PROMPT_VERSION = "v2";
  assert.equal(buildGroundedSystemInstruction(), resolveGroundedPrompt("v2").system);
  assert.equal(buildGroundedUserPrompt(params), resolveGroundedPrompt("v2").buildUser(params));
});

test("conversation and insufficient templates are distinct", () => {
  const conversation = resolvePromptTemplate("conversation").buildUser({
    ...params,
    history: [{ role: "user", content: "Earlier question" }],
  });
  const insufficient = resolvePromptTemplate("insufficient").buildUser(params);
  assert.match(conversation, /Earlier question/);
  assert.match(insufficient, /do not contain enough information/);
});
