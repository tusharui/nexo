import "dotenv/config";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createGeminiEmbeddingClient, embedTexts } from "@/lib/embeddings/gemini";

const hasKey = Boolean(process.env.GEMINI_API_KEY);

test(
  "live Gemini embedding integration",
  { skip: !hasKey },
  async () => {
    const client = createGeminiEmbeddingClient();
    const results = await embedTexts({
      texts: ["Recallix stores document chunks for retrieval."],
      taskType: "RETRIEVAL_DOCUMENT",
      config: { dimensions: 768 },
      embedContent: (request) => client.models.embedContent(request),
    });

    assert.equal(results.length, 1);
    assert.equal(results[0]?.status, "SUCCESS");
    assert.equal(results[0]?.vector.length, 768);
    const norm = Math.sqrt(
      results[0]!.vector.reduce((sum, value) => sum + value * value, 0),
    );
    assert.ok(Math.abs(norm - 1) < 1e-6);
  },
);
