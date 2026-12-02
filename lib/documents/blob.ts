import { BlobNotFoundError, del, get } from "@vercel/blob";
import { getMaxUploadSizeBytes } from "@/lib/documents/file-validation";

export class StorageConfigurationError extends Error {
  constructor() {
    super("Blob storage is not configured");
    this.name = "StorageConfigurationError";
  }
}

export class StorageObjectNotFoundError extends Error {
  constructor() {
    super("Stored file not found");
    this.name = "StorageObjectNotFoundError";
  }
}

export class StorageObjectTooLargeError extends Error {
  constructor() {
    super("Stored file exceeds the maximum allowed size");
    this.name = "StorageObjectTooLargeError";
  }
}

export interface BlobGateway {
  delete(pathname: string): Promise<void>;
  read(pathname: string): Promise<{
    stream: ReadableStream<Uint8Array>;
    contentType: string;
    size: number;
  }>;
  readBytes(pathname: string): Promise<Uint8Array>;
}

function getBlobToken(): string {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) {
    throw new StorageConfigurationError();
  }
  return token;
}

export const vercelBlobGateway: BlobGateway = {
  async delete(pathname) {
    try {
      await del(pathname, { token: getBlobToken() });
    } catch (error) {
      if (error instanceof BlobNotFoundError) {
        return;
      }
      throw error;
    }
  },
  async read(pathname) {
    const result = await get(pathname, { token: getBlobToken(), access: "private" });
    if (!result || result.statusCode !== 200) {
      throw new StorageObjectNotFoundError();
    }
    return {
      stream: result.stream,
      contentType: result.blob.contentType,
      size: result.blob.size,
    };
  },
  async readBytes(pathname) {
    const { stream } = await this.read(pathname);
    const reader = stream.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    const limit = getMaxUploadSizeBytes();

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > limit) {
          throw new StorageObjectTooLargeError();
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }

    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return bytes;
  },
};
