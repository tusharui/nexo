import "dotenv/config";
import assert from "node:assert/strict";
import { test } from "node:test";
import { ExtractionError } from "@/lib/extraction/errors";
import { finalizeExtraction, normalizeExtractionText } from "@/lib/extraction/normalize";
import { docxParser } from "@/lib/extraction/parsers/docx";
import { markdownParser } from "@/lib/extraction/parsers/markdown";
import { pdfParser } from "@/lib/extraction/parsers/pdf";
import { txtParser } from "@/lib/extraction/parsers/txt";
import { getParser } from "@/lib/extraction/registry";
import type { ExtractionInput } from "@/lib/extraction/types";
import {
  corruptedFixture,
  docxFixture,
  pdfFixture,
  utf8Bytes,
} from "./fixtures/documents";

function input(filename: string, bytes: Uint8Array, mimeType: string): ExtractionInput {
  return { filename, bytes, mimeType, fileSize: bytes.byteLength };
}

function expectCode(code: string) {
  return (error: unknown): boolean =>
    error instanceof ExtractionError && error.code === code;
}

test("extracts a single-page PDF with page metadata", async () => {
  const bytes = await pdfFixture(["Hello extraction from page one"]);
  const result = await pdfParser.parse(
    input("one.pdf", bytes, "application/pdf"),
  );

  assert.match(result.text, /Hello extraction from page one/);
  assert.equal(result.metadata.pageCount, 1);
  assert.equal(result.metadata.extractionMethod, "unpdf/pdfjs");
  assert.equal(result.sections?.[0]?.pageNumber, 1);
});

test("extracts a multi-page PDF and records page boundaries", async () => {
  const bytes = await pdfFixture(["First page content", "Second page content"]);
  const result = await pdfParser.parse(
    input("two.pdf", bytes, "application/pdf"),
  );

  assert.equal(result.metadata.pageCount, 2);
  assert.equal(result.sections?.length, 2);
  assert.deepEqual(
    result.sections?.map((section) => section.pageNumber),
    [1, 2],
  );
});

test("warns about an empty PDF page but keeps text from other pages", async () => {
  const bytes = await pdfFixture(["Readable page", ""]);
  const result = await pdfParser.parse(
    input("mixed.pdf", bytes, "application/pdf"),
  );

  assert.match(result.text, /Readable page/);
  assert.ok(result.warnings.some((warning) => warning.includes("Page 2")));
});

test("rejects a PDF with no extractable text", async () => {
  const bytes = await pdfFixture([""]);
  await assert.rejects(
    () => pdfParser.parse(input("empty.pdf", bytes, "application/pdf")),
    expectCode("NO_TEXT"),
  );
});

test("handles a corrupted PDF safely", async () => {
  await assert.rejects(
    () =>
      pdfParser.parse(
        input("broken.pdf", corruptedFixture(), "application/pdf"),
      ),
    expectCode("CORRUPTED_FILE"),
  );
});

test("extracts DOCX headings, paragraphs and table text", async () => {
  const bytes = await docxFixture();
  const result = await docxParser.parse(
    input(
      "report.docx",
      bytes,
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ),
  );

  assert.match(result.text, /Project Report/);
  assert.match(result.text, /Intro paragraph for extraction/);
  assert.match(result.text, /Alpha/);
  assert.match(result.text, /42/);
  assert.match(result.text, /\|/);
  assert.equal(result.metadata.extractionMethod, "mammoth-html");
  assert.ok(result.sections?.some((section) => section.heading === "Details"));
});

test("handles a corrupted DOCX safely", async () => {
  await assert.rejects(
    () =>
      docxParser.parse(
        input(
          "broken.docx",
          corruptedFixture(),
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ),
      ),
    expectCode("CORRUPTED_FILE"),
  );
});

test("normalizes BOM, CRLF, null bytes and excessive blank lines in TXT", async () => {
  const bytes = utf8Bytes(
    "\uFEFFFirst paragraph\r\n\r\n\r\n\r\nSecond\u0000 paragraph\ntrailing   ",
  );
  const result = await txtParser.parse(
    input("notes.txt", bytes, "text/plain"),
  );

  assert.match(result.text, /First paragraph/);
  assert.match(result.text, /Second paragraph/);
  assert.ok(!result.text.includes("\u0000"));
  assert.ok(!result.text.includes("\uFEFF"));
  assert.ok(!result.text.includes("\n\n\n"));
  assert.equal(result.metadata.extractionMethod, "utf8-text");
});

test("reports invalid UTF-8 sequences without discarding valid text", async () => {
  const bytes = new Uint8Array([0xff, 0xfe, ...utf8Bytes("valid text")]);
  const result = await txtParser.parse(
    input("binary.txt", bytes, "text/plain"),
  );

  assert.match(result.text, /valid text/);
  assert.ok(result.warnings.some((warning) => warning.includes("UTF-8")));
});

test("rejects an empty TXT file", async () => {
  await assert.rejects(
    () =>
      txtParser.parse(
        input("empty.txt", utf8Bytes("   \n\n"), "text/plain"),
      ),
    expectCode("NO_TEXT"),
  );
});

test("preserves Markdown headings, lists, code blocks and links", async () => {
  const markdown = [
    "# Title",
    "",
    "Intro paragraph.",
    "",
    "- first item",
    "- second item",
    "",
    "```ts",
    "const value = 1;",
    "```",
    "",
    "See [docs](https://example.com).",
  ].join("\n");
  const result = await markdownParser.parse(
    input("readme.md", utf8Bytes(markdown), "text/markdown"),
  );

  assert.match(result.text, /^# Title/);
  assert.match(result.text, /- first item/);
  assert.match(result.text, /```ts/);
  assert.match(result.text, /https:\/\/example\.com/);
  assert.ok(result.sections?.some((section) => section.heading === "Title"));
  assert.equal(result.metadata.extractionMethod, "markdown-utf8");
});

test("registry rejects unsupported formats", () => {
  assert.throws(() => getParser("archive.zip"), expectCode("UNSUPPORTED_FORMAT"));
});

test("normalization keeps meaningful line breaks and word counts", () => {
  const normalized = normalizeExtractionText("a  b\r\n\r\n\r\nline two");
  assert.equal(normalized, "a  b\n\nline two");

  const result = finalizeExtraction({
    rawText: "one two three",
    base: {
      filename: "x.txt",
      mimeType: "text/plain",
      fileSize: 13,
      extractionMethod: "test",
    },
  });
  assert.equal(result.metadata.wordCount, 3);
  assert.equal(result.metadata.characterCount, 13);
});
