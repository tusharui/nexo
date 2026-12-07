import { randomUUID } from "node:crypto";
import { z } from "zod";

export class FileValidationError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "FileValidationError";
    this.status = status;
  }
}

const SUPPORTED_TYPES = {
  ".pdf": {
    mimeType: "application/pdf",
    accepted: ["application/pdf"],
    label: "PDF",
  },
  ".docx": {
    mimeType:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    accepted: [
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ],
    label: "Word document",
  },
  ".txt": {
    mimeType: "text/plain",
    accepted: ["text/plain"],
    label: "Plain text",
  },
  ".md": {
    mimeType: "text/markdown",
    accepted: ["text/markdown", "text/x-markdown", "text/plain"],
    label: "Markdown",
  },
} as const;

export type SupportedExtension = keyof typeof SUPPORTED_TYPES;

export const SUPPORTED_FILE_EXTENSIONS = Object.keys(
  SUPPORTED_TYPES,
) as SupportedExtension[];

const maxSizeSchema = z.coerce.number().int().positive();

export function getMaxUploadSizeBytes(): number {
  return maxSizeSchema.parse(process.env.MAX_UPLOAD_SIZE_BYTES ?? 104857600);
}

export interface UploadFileInput {
  filename: string;
  mimeType: string;
  size: number;
}

export interface ValidatedUploadFile {
  originalFilename: string;
  extension: SupportedExtension;
  mimeType: string;
  size: number;
}

export function validateUploadFile(input: UploadFileInput): ValidatedUploadFile {
  if (
    typeof input.filename !== "string" ||
    input.filename.length === 0 ||
    input.filename.length > 255 ||
    /[\\/]/.test(input.filename) ||
    input.filename.includes("..") ||
    /[\u0000-\u001f\u007f]/.test(input.filename)
  ) {
    throw new FileValidationError("Invalid filename");
  }

  const dotIndex = input.filename.lastIndexOf(".");
  const extension = input.filename
    .slice(dotIndex)
    .toLowerCase() as SupportedExtension;

  if (dotIndex <= 0 || !(extension in SUPPORTED_TYPES)) {
    throw new FileValidationError(
      `Unsupported file type. Allowed: ${SUPPORTED_FILE_EXTENSIONS.join(", ")}`,
    );
  }

  const declaredMimeType =
    typeof input.mimeType === "string"
      ? input.mimeType.split(";")[0]?.trim().toLowerCase() ?? ""
      : "";

  const spec = SUPPORTED_TYPES[extension];
  if (
    declaredMimeType.length > 0 &&
    !spec.accepted.includes(declaredMimeType as never)
  ) {
    throw new FileValidationError("MIME type does not match the file extension");
  }

  if (!Number.isInteger(input.size) || input.size <= 0) {
    throw new FileValidationError("File is empty or has an invalid size");
  }

  if (input.size > getMaxUploadSizeBytes()) {
    throw new FileValidationError("File exceeds the maximum upload size", 413);
  }

  return {
    originalFilename: input.filename,
    extension,
    mimeType: spec.mimeType,
    size: input.size,
  };
}

export function detectFileSignature(bytes: Uint8Array): SupportedExtension | null {
  if (bytes.length >= 5 &&
    bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 &&
    bytes[3] === 0x46 && bytes[4] === 0x2d) {
    return ".pdf";
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04
  ) {
    const header = Buffer.from(bytes.subarray(0, Math.min(4096, bytes.length))).toString("latin1");
    return header.includes("word/") ? ".docx" : null;
  }
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (!text.includes("\u0000")) return ".txt";
  } catch {
    return null;
  }
  return null;
}

export function validateFileSignature(
  bytes: Uint8Array,
  expected: SupportedExtension,
): void {
  const detected = detectFileSignature(bytes);
  if (detected !== expected && !(expected === ".md" && detected === ".txt")) {
    throw new FileValidationError(
      `File contents do not match the ${expected} extension`,
    );
  }
}

export function buildStorageKey(params: {
  organizationId: string;
  knowledgeBaseId: string;
  documentId: string;
  extension: SupportedExtension;
}): string {
  const safeExtension = params.extension.replace(/[^.a-z0-9]/g, "");
  return `organizations/${params.organizationId}/knowledge-bases/${params.knowledgeBaseId}/documents/${params.documentId}/${randomUUID()}${safeExtension}`;
}
