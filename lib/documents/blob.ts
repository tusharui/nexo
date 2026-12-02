import { BlobNotFoundError, del, get } from "@vercel/blob";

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

export interface BlobGateway {
  delete(pathname: string): Promise<void>;
  read(pathname: string): Promise<{
    stream: ReadableStream<Uint8Array>;
    contentType: string;
    size: number;
  }>;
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
};
