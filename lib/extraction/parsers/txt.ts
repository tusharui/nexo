import { ExtractionError } from "@/lib/extraction/errors";
import { finalizeExtraction } from "@/lib/extraction/normalize";
import type { DocumentParser, ExtractionInput } from "@/lib/extraction/types";

export function decodeUtf8(bytes: Uint8Array): { text: string; replaced: boolean } {
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  return { text, replaced: text.includes("\uFFFD") };
}

export const txtParser: DocumentParser = {
  extension: ".txt",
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
          extractionMethod: "utf8-text",
        },
        warnings,
      });
    } catch (error) {
      if (error instanceof ExtractionError) throw error;
      throw new ExtractionError(
        "CORRUPTED_FILE",
        "Could not read this text file",
        false,
      );
    }
  },
};
