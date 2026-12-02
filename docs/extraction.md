# Document extraction architecture

Parsing runs server-side only. The browser never sees Blob credentials or file contents during extraction.

## Flow

1. A background worker calls `extractDocument(documentId)` from `lib/extraction/service.ts`.
2. The service looks up the document and verifies that `uploadedBy` still has an active membership in the owning organization.
3. `claimDocumentForExtraction` atomically moves `PENDING` (or stale `FAILED`/`PROCESSING`) documents to `PROCESSING`. Recent `PROCESSING` documents and completed extractions are skipped, which makes job retries idempotent.
4. The file is streamed from the existing private Vercel Blob store through `BlobGateway.readBytes`.
5. The registered parser for the file extension extracts text and structured sections.
6. Shared normalization removes invalid control characters, normalizes line endings and excessive blank lines, and preserves paragraphs, lists, indentation and code fences.
7. `persistExtraction` upserts `DocumentExtraction` and moves the document to `EXTRACTED` in one Prisma transaction.
8. Any handled failure moves the document to `FAILED` with a safe error message. Empty extractions never become `EXTRACTED`.

## Parsers

| Format | Module | Library | Method |
| --- | --- | --- | --- |
| PDF | `lib/extraction/parsers/pdf.ts` | `unpdf` | `unpdf/pdfjs` |
| DOCX | `lib/extraction/parsers/docx.ts` | `mammoth` | `mammoth-html` |
| TXT | `lib/extraction/parsers/txt.ts` | `TextDecoder` | `utf8-text` |
| Markdown | `lib/extraction/parsers/markdown.ts` | `TextDecoder` | `markdown-utf8` |

All parsers implement the `DocumentParser` interface and return `ExtractionResult`.

## Limits

- 10 MB configured upload limit (or `MAX_UPLOAD_SIZE_BYTES`) is reused for extraction.
- PDFs over 500 pages and PDFs with excessive declared image sizes are rejected.
- Extraction and blob reads are bounded by a 60 second timeout.
- No OCR is performed. Image-only PDFs produce a warning and, if no text exists anywhere, a `NO_TEXT` failure.
- Password-protected PDFs are rejected.
- DOCX images are ignored; headings, paragraphs, lists and tables are preserved as text.
- Markdown syntax is intentionally preserved because it carries structure for future chunking.

## Background job integration

Inngest is not currently installed. When it is configured, the worker should call `extractDocument(documentId)` and rely on the claim/outcome result:

- `extracted` — extraction completed
- `skipped` — already done, in flight, or document missing
- `failed` — error code and safe message; retry only for retryable codes if desired

The service has injectable dependencies for testing and can also be invoked by a trusted server-only script. Do not add an unauthenticated HTTP route that parses arbitrary document IDs.
