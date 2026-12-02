import { ExtractionError } from "@/lib/extraction/errors";
import { docxParser } from "@/lib/extraction/parsers/docx";
import { markdownParser } from "@/lib/extraction/parsers/markdown";
import { pdfParser } from "@/lib/extraction/parsers/pdf";
import { txtParser } from "@/lib/extraction/parsers/txt";
import type { DocumentParser } from "@/lib/extraction/types";

const parsers: Record<string, DocumentParser> = {
  ".pdf": pdfParser,
  ".docx": docxParser,
  ".txt": txtParser,
  ".md": markdownParser,
};

export function getParser(filename: string): DocumentParser {
  const match = /\.([^.]+)$/.exec(filename.toLowerCase());
  const extension = match ? `.${match[1]}` : "";
  const parser = parsers[extension];
  if (!parser) {
    throw new ExtractionError(
      "UNSUPPORTED_FORMAT",
      "Unsupported document format",
      false,
    );
  }
  return parser;
}

export const supportedParserExtensions = Object.keys(parsers);
