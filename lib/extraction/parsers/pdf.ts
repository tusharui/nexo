import { extractText, getDocumentProxy } from "unpdf";
import { ExtractionError } from "@/lib/extraction/errors";
import {
  finalizeExtraction,
  hasMeaningfulText,
  normalizeExtractionText,
} from "@/lib/extraction/normalize";
import type {
  DocumentParser,
  ExtractionInput,
  ExtractionSection,
} from "@/lib/extraction/types";

const MAX_PDF_PAGES = Number.parseInt(process.env.NEXO_MAX_PDF_PAGES ?? "2000", 10) || 2000;
const MAX_IMAGE_SIZE = 16_777_216;

export const pdfParser: DocumentParser = {
  extension: ".pdf",
  async parse(input: ExtractionInput) {
    try {
      const document = await getDocumentProxy(input.bytes, {
        maxImageSize: MAX_IMAGE_SIZE,
      });
      if (document.numPages > MAX_PDF_PAGES) {
        throw new ExtractionError(
          "TOO_LARGE",
          "PDF has too many pages to process",
          false,
        );
      }

      const { totalPages, text } = await extractText(document);
      const pages = Array.isArray(text) ? text : [text];
      const warnings: string[] = [];
      const sections: ExtractionSection[] = pages.map((page, index) => {
        if (!hasMeaningfulText(normalizeExtractionText(page))) {
          warnings.push(`Page ${index + 1} contains no extractable text`);
        }
        return { text: page, pageNumber: index + 1 };
      });

      return finalizeExtraction({
        rawText: pages.join("\n\n"),
        base: {
          filename: input.filename,
          mimeType: input.mimeType,
          fileSize: input.fileSize,
          pageCount: totalPages,
          extractionMethod: "unpdf/pdfjs",
        },
        sections,
        warnings,
      });
    } catch (error) {
      if (error instanceof ExtractionError) throw error;
      const message = error instanceof Error ? error.message : "";
      if (/password|encrypt/i.test(message)) {
        throw new ExtractionError(
          "PASSWORD_PROTECTED",
          "Password-protected PDFs are not supported",
          false,
        );
      }
      throw new ExtractionError(
        "CORRUPTED_FILE",
        "Could not read this PDF file",
        false,
      );
    }
  },
};
