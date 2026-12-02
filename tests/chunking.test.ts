import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { chunkDocument } from "@/lib/chunking/chunk";
import { defaultChunkingConfig } from "@/lib/chunking/config";
import { ChunkingError } from "@/lib/chunking/errors";
import { isMeaningfulText, splitTextIntoSpans } from "@/lib/chunking/split";
import type { ChunkingConfig, TextChunk } from "@/lib/chunking/types";
import type { ExtractionSection } from "@/lib/extraction/types";

const document = {
  id: "11111111-1111-4111-8111-111111111111",
  organizationId: "22222222-2222-4222-8222-222222222222",
  knowledgeBaseId: "33333333-3333-4333-8333-333333333333",
  filename: "source.txt",
};

function makeChunks(
  text: string,
  config: Partial<ChunkingConfig> = {},
  sections?: ExtractionSection[],
): TextChunk[] {
  return chunkDocument({ text, document, config, sections });
}

function assertInvariants(
  chunks: TextChunk[],
  text: string,
  config: Partial<ChunkingConfig> = {},
): void {
  const resolved = { ...defaultChunkingConfig, ...config };
  assert.ok(chunks.length > 0);

  for (const [index, chunk] of chunks.entries()) {
    assert.equal(chunk.index, index);
    assert.ok(chunk.content.length > 0);
    assert.equal(chunk.content, text.slice(chunk.metadata.startChar, chunk.metadata.endChar));
    assert.equal(chunk.metadata.characterCount, chunk.content.length);
    assert.ok(chunk.metadata.startChar >= 0);
    assert.ok(chunk.metadata.endChar <= text.length);
    assert.ok(chunk.content.length <= resolved.chunkSize);
    assert.equal(chunk.metadata.documentId, document.id);
    assert.equal(chunk.metadata.organizationId, document.organizationId);
    assert.equal(chunk.metadata.knowledgeBaseId, document.knowledgeBaseId);
    assert.ok(isMeaningfulText(chunk.content));

    const previous = chunks[index - 1];
    if (previous) {
      assert.ok(chunk.metadata.startChar >= previous.metadata.endChar - resolved.chunkOverlap);
      assert.ok(chunk.metadata.startChar < chunk.metadata.endChar);
    }
  }
}

test("small document produces one exact chunk", () => {
  const text = "A short document.";
  const chunks = makeChunks(text);
  assertInvariants(chunks, text);
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0]?.metadata.startChar, 0);
  assert.equal(chunks[0]?.metadata.endChar, text.length);
});

test("long paragraph is recursively split within the size limit", () => {
  const text = "This paragraph contains several useful sentences. ".repeat(120);
  const chunks = makeChunks(text);
  assertInvariants(chunks, text);
  assert.ok(chunks.length > 3);
});

test("multiple paragraphs stay coherent and small tail sections are merged", () => {
  const text = [
    "First paragraph with enough content to stand alone as a chunk.",
    "Second paragraph with enough content to stand alone as a chunk.",
    "Tiny tail.",
  ].join("\n\n");
  const config = { chunkSize: 120, chunkOverlap: 20, minChunkSize: 40 };
  const chunks = makeChunks(text, config);
  assertInvariants(chunks, text, config);
  assert.ok(chunks.length < 4);
  assert.ok(chunks.some((chunk) => chunk.content.includes("Tiny tail.")));
});

test("Markdown headings are preserved as section metadata", () => {
  const text = [
    "# Introduction",
    "",
    "Intro body with several words for chunking.",
    "",
    "## Details",
    "",
    "Details body with several words for chunking.",
  ].join("\n");
  const sections: ExtractionSection[] = [
    { heading: "Introduction", text: "# Introduction\n\nIntro body with several words for chunking." },
    { heading: "Details", text: "## Details\n\nDetails body with several words for chunking." },
  ];
  const config = { chunkSize: 90, chunkOverlap: 10, minChunkSize: 20 };
  const chunks = makeChunks(text, config, sections);
  assertInvariants(chunks, text, config);
  assert.ok(chunks.some((chunk) => chunk.metadata.sectionHeading === "Introduction"));
  assert.ok(chunks.some((chunk) => chunk.metadata.sectionHeading === "Details"));
});

test("nested lists are preserved line by line", () => {
  const text = [
    "- parent item",
    "  - nested item one",
    "  - nested item two",
    "- second parent",
  ].join("\n");
  const chunks = makeChunks(text, { chunkSize: 200, chunkOverlap: 0 });
  assertInvariants(chunks, text, { chunkSize: 200, chunkOverlap: 0 });
  assert.ok(chunks.some((chunk) => chunk.content.includes("  - nested item two")));
});

test("fenced code blocks are not split internally when they fit", () => {
  const text = [
    "# Guide",
    "",
    "Intro paragraph before the example code.",
    "",
    "```ts",
    "const a = 1;",
    "",
    "const b = 2;",
    "```",
    "",
    "Closing paragraph after the example.",
  ].join("\n");
  const config = { chunkSize: 300, chunkOverlap: 20, minChunkSize: 20 };
  const chunks = makeChunks(text, config);
  assertInvariants(chunks, text, config);
  assert.ok(
    chunks.some(
      (chunk) =>
        chunk.content.includes("```ts") &&
        chunk.content.includes("const a = 1;") &&
        chunk.content.includes("const b = 2;") &&
        chunk.content.includes("```"),
    ),
  );
});

test("tables remain readable within a chunk", () => {
  const text = [
    "| Name | Value |",
    "| --- | --- |",
    "| alpha | 1 |",
    "| beta | 2 |",
    "",
    "Table notes after the rows.",
  ].join("\n");
  const config = { chunkSize: 250, chunkOverlap: 0, minChunkSize: 20 };
  const chunks = makeChunks(text, config);
  assert.ok(
    chunks.some(
      (chunk) =>
        chunk.content.includes("| alpha | 1 |") &&
        chunk.content.includes("| beta | 2 |"),
    ),
  );
});

test("PDF sections carry page numbers into chunk metadata", () => {
  const firstPage = "The first page contains unique alpha content.";
  const secondPage = "The second page contains unique beta content.";
  const text = `${firstPage}\n\n${secondPage}`;
  const sections: ExtractionSection[] = [
    { text: firstPage, pageNumber: 1 },
    { text: secondPage, pageNumber: 2 },
  ];
  const config = { chunkSize: 80, chunkOverlap: 10, minChunkSize: 20 };
  const chunks = makeChunks(text, config, sections);
  assertInvariants(chunks, text, config);
  assert.ok(chunks.some((chunk) => chunk.metadata.pageNumber === 1));
  assert.ok(chunks.some((chunk) => chunk.metadata.pageNumber === 2));
});

test("DOCX section headings are attached to chunks", () => {
  const text = "Report\n\nBody one with words.\n\nDetails\n\nBody two with words.";
  const sections: ExtractionSection[] = [
    { heading: "Report", text: "Report\n\nBody one with words." },
    { heading: "Details", text: "Details\n\nBody two with words." },
  ];
  const config = { chunkSize: 40, chunkOverlap: 5, minChunkSize: 10 };
  const chunks = makeChunks(text, config, sections);
  assertInvariants(chunks, text, config);
  assert.ok(chunks.some((chunk) => chunk.metadata.sectionHeading === "Report"));
});

test("Unicode text is chunked without losing characters", () => {
  const text = "日本語の文章です。".repeat(30) + "\n\n" + "Текст на русском языке.".repeat(20);
  const config = { chunkSize: 120, chunkOverlap: 20, minChunkSize: 20 };
  const chunks = makeChunks(text, config);
  assertInvariants(chunks, text, config);
  assert.ok(chunks.some((chunk) => chunk.content.includes("日本語")));
  assert.ok(chunks.some((chunk) => chunk.content.includes("Текст")));
});

test("very long unbroken strings use character fallback", () => {
  const text = "a".repeat(2500);
  const chunks = makeChunks(text, { chunkSize: 1000, chunkOverlap: 150 });
  assertInvariants(chunks, text);
  assert.ok(chunks.length >= 3);
  assert.ok(chunks.every((chunk) => chunk.content.length <= 1000));
});

test("empty and whitespace-only text is rejected", () => {
  assert.throws(
    () => makeChunks(""),
    (error: unknown) =>
      error instanceof ChunkingError && error.code === "EMPTY_TEXT",
  );
  assert.throws(
    () => makeChunks("  \n\n\t  "),
    (error: unknown) =>
      error instanceof ChunkingError && error.code === "EMPTY_TEXT",
  );
});

test("overlap is bounded and intentional", () => {
  const text = "word ".repeat(400);
  const config = { chunkSize: 200, chunkOverlap: 50, minChunkSize: 20 };
  const chunks = makeChunks(text, config);
  assertInvariants(chunks, text, config);
  assert.ok(chunks.length > 5);
  for (let index = 1; index < chunks.length; index += 1) {
    const previous = chunks[index - 1];
    const current = chunks[index];
    if (previous && current) {
      assert.ok(previous.metadata.endChar - current.metadata.startChar <= 50);
    }
  }
});

test("configuration validation rejects invalid values", () => {
  assert.throws(
    () => makeChunks("some text here", { chunkOverlap: 200, chunkSize: 100 }),
    (error: unknown) => error instanceof z.ZodError,
  );
  assert.throws(
    () => makeChunks("some text here", { chunkSize: 5000 }),
    (error: unknown) => error instanceof z.ZodError,
  );
});

test("chunk indexes are sequential and output is deterministic", () => {
  const text = "Deterministic content. ".repeat(80);
  const first = makeChunks(text);
  const second = makeChunks(text);
  assert.deepEqual(first, second);
  assert.deepEqual(
    first.map((chunk) => chunk.index),
    first.map((_chunk, index) => index),
  );
});

test("maxChunks prevents pathological chunk counts", () => {
  const text = "short words ".repeat(100);
  assert.throws(
    () =>
      makeChunks(text, {
        chunkSize: 20,
        chunkOverlap: 0,
        minChunkSize: 5,
        maxChunks: 2,
      }),
    (error: unknown) =>
      error instanceof ChunkingError && error.code === "LIMIT_EXCEEDED",
  );
});

test("a pluggable length function can replace character length", () => {
  const text = "ab ".repeat(200);
  const config = { chunkSize: 100, chunkOverlap: 20, minChunkSize: 20 };
  const chunks = chunkDocument({
    text,
    document,
    config,
    lengthFn: (value) => Math.ceil(value.length / 2),
  });
  assert.ok(chunks.length > 0);
  assert.ok(chunks.every((chunk) => Math.ceil(chunk.content.length / 2) <= 100));
  assert.ok(chunks.every((chunk) => chunk.metadata.characterCount === chunk.content.length));
});

test("property-style invariant: every meaningful character is covered", () => {
  const samples = [
    "Alpha beta gamma.",
    "First paragraph.\n\nSecond paragraph with more words.",
    "Item one\n  - nested\nItem two\n\nEnd section.",
    "# Heading\n\nBody with unicode 日本語 and русский text.",
    "x".repeat(1500),
    "Sentence one. Sentence two! Sentence three? ".repeat(20),
  ];

  for (const text of samples) {
    const spans = splitTextIntoSpans(text, defaultChunkingConfig, (value) => value.length);
    const covered = new Set<number>();
    for (const span of spans) {
      for (let index = span.start; index < span.end; index += 1) covered.add(index);
    }
    for (let index = 0; index < text.length; index += 1) {
      const character = text[index];
      if (character && isMeaningfulText(character)) {
        assert.ok(covered.has(index), `character ${index} was not covered`);
      }
    }
  }
});
