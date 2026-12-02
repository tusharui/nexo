import { ExtractionError } from "@/lib/extraction/errors";
import { finalizeExtraction } from "@/lib/extraction/normalize";
import { decodeUtf8 } from "@/lib/extraction/parsers/txt";
import type {
  DocumentParser,
  ExtractionInput,
  ExtractionSection,
} from "@/lib/extraction/types";

function markdownSections(text: string): ExtractionSection[] {
  const sections: ExtractionSection[] = [];
  let heading: string | undefined;
  let buffer: string[] = [];
  let inFence = false;

  const flush = () => {
    if (buffer.join("").trim().length > 0) {
      sections.push(heading ? { heading, text: buffer.join("\n") } : { text: buffer.join("\n") });
    }
    buffer = [];
  };

  for (const line of text.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      buffer.push(line);
      continue;
    }
    const match = inFence ? null : /^(#{1,6})\s+(.+)$/.exec(line);
    if (match) {
      flush();
      heading = match[2]?.trim();
      buffer.push(line);
      continue;
    }
    buffer.push(line);
  }
  flush();

  return sections;
}

export const markdownParser: DocumentParser = {
  extension: ".md",
  async parse(input: ExtractionInput) {
    try {
      const { text, replaced } = decodeUtf8(input.bytes);
      const warnings = replaced
        ? ["Some bytes could not be decoded as UTF-8 and were replaced"]
        : [];
      return finalizeExtraction({
        rawText: text,
        base: {
          filename: input.filename,
          mimeType: input.mimeType,
          fileSize: input.fileSize,
          extractionMethod: "markdown-utf8",
        },
        sections: markdownSections(text),
        warnings,
      });
    } catch (error) {
      if (error instanceof ExtractionError) throw error;
      throw new ExtractionError(
        "CORRUPTED_FILE",
        "Could not read this Markdown file",
        false,
      );
    }
  },
};
