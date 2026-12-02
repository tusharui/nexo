import { resolveEmbeddingConfig } from "@/lib/embeddings/config";
console.log(resolveEmbeddingConfig({ batchSize: 2, dimensions: 128 }));
