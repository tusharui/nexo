import mammoth from "mammoth";
import { ExtractionError } from "@/lib/extraction/errors";
import { finalizeExtraction } from "@/lib/extraction/normalize";
import type {
  DocumentParser,
  ExtractionInput,
  ExtractionSection,
} from "@/lib/extraction/types";

function decodeEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_match, code: string) =>
      String.fromCodePoint(Number(code)),
    );
}

function htmlToSections(html: string): ExtractionSection[] {
  const sections: ExtractionSection[] = [];
  let heading: string | undefined;
  let buffer: string[] = [];
  let linkUrl: string | null = null;

  const flush = () => {
    const text = buffer.join("");
    if (text.trim().length > 0) {
      sections.push(heading ? { heading, text } : { text });
    }
    buffer = [];
  };

  const tokens = html.split(
    /(<\/?(?:h[1-6]|p|li|tr|td|th|br|ul|ol|table|a|strong|em|span)[^>]*>)/gi,
  );

  for (const token of tokens) {
    if (token.length === 0) continue;

    if (/^<h[1-6]\b/i.test(token)) {
      flush();
      heading = undefined;
      continue;
    }
    if (/^<\/h[1-6]\s*>/i.test(token)) {
      heading = buffer
        .join("")
        .replace(/\s+/g, " ")
        .trim();
      buffer = [];
      continue;
    }
    if (/^<a\b/i.test(token)) {
      const match = /href="([^"]*)"/i.exec(token);
      linkUrl = match?.[1] ?? null;
      continue;
    }
    if (/^<\/a\s*>/i.test(token)) {
      if (linkUrl) buffer.push(` (${linkUrl})`);
      linkUrl = null;
      continue;
    }
    if (/^(?:<br\b|<\/(?:p|li|tr)\s*>)/i.test(token)) {
      buffer.push("\n");
      continue;
    }
    if (/^<\/(?:td|th)\s*>/i.test(token)) {
      buffer.push(" | ");
      continue;
    }
    if (token.startsWith("<")) continue;

    buffer.push(decodeEntities(token));
  }

  flush();
  return sections;
}

export const docxParser: DocumentParser = {
  extension: ".docx",
  async parse(input: ExtractionInput) {
    try {
      const result = await mammoth.convertToHtml(
        { buffer: Buffer.from(input.bytes) },
        { styleMap: [] },
      );
      const sections = htmlToSections(result.value);
      const warnings = result.messages
        .filter((message) => message.type === "warning")
        .map((message) => message.message)
        .slice(0, 20);

      return finalizeExtraction({
        rawText: sections
          .map((section) =>
            section.heading
              ? `${section.heading}\n${section.text}`
              : section.text,
          )
          .join("\n\n"),
        base: {
          filename: input.filename,
          mimeType: input.mimeType,
          fileSize: input.fileSize,
          extractionMethod: "mammoth-html",
        },
        sections,
        warnings,
      });
    } catch (error) {
      if (error instanceof ExtractionError) throw error;
      throw new ExtractionError(
        "CORRUPTED_FILE",
        "Could not read this DOCX file",
        false,
      );
    }
  },
};
