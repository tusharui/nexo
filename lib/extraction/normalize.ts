import { ExtractionError } from "@/lib/extraction/errors";
import type {
  ExtractionMetadata,
  ExtractionResult,
  ExtractionSection,
} from "@/lib/extraction/types";

export function normalizeLineEndings(value: string): string {
  return value.replace(/\r\n?/g, "\n");
}

export function stripInvalidCharacters(value: string): string {
  return value
    .replace(/^\uFEFF/, "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
}

export function normalizeExtractionText(value: string): string {
  const lines = stripInvalidCharacters(normalizeLineEndings(value))
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, ""));
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function hasMeaningfulText(value: string): boolean {
  return /[\p{L}\p{N}]/u.test(value);
}

export function countWords(value: string): number {
  const trimmed = value.trim();
  return trimmed.length === 0 ? 0 : trimmed.split(/\s+/u).length;
}

export function finalizeExtraction(params: {
  rawText: string;
  base: Omit<ExtractionMetadata, "wordCount" | "characterCount">;
  sections?: ExtractionSection[];
  warnings?: string[];
}): ExtractionResult {
  const text = normalizeExtractionText(params.rawText);
  if (!hasMeaningfulText(text)) {
    throw new ExtractionError(
      "NO_TEXT",
      "No readable text could be extracted from this document",
      false,
    );
  }

  const sections = params.sections
    ?.map((section) => ({
      ...section,
      text: normalizeExtractionText(section.text),
    }))
    .filter((section) => hasMeaningfulText(section.text));

  return {
    text,
    metadata: {
      ...params.base,
      wordCount: countWords(text),
      characterCount: text.length,
    },
    sections,
    warnings: params.warnings ?? [],
  };
}
