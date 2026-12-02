export interface ExtractionMetadata {
  filename: string;
  mimeType: string;
  fileSize: number;
  pageCount?: number;
  wordCount: number;
  characterCount: number;
  extractionMethod: string;
}

export interface ExtractionSection {
  heading?: string;
  text: string;
  pageNumber?: number;
}

export interface ExtractionResult {
  text: string;
  metadata: ExtractionMetadata;
  sections?: ExtractionSection[];
  warnings: string[];
}

export interface ExtractionInput {
  bytes: Uint8Array;
  filename: string;
  mimeType: string;
  fileSize: number;
}

export interface DocumentParser {
  readonly extension: string;
  parse(input: ExtractionInput): Promise<ExtractionResult>;
}
