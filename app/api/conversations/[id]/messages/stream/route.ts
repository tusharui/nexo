import { z } from "zod";
import { connection } from "next/server";
import { prisma } from "@/lib/db";
import { createMessage, createCitation } from "@/lib/db/access";
import { loadConversationHistory } from "@/lib/conversation/history";
import { generateGroundedAnswer } from "@/lib/generation/service";
import { extractAnswerDelta } from "@/lib/generation/stream";
import { apiErrorResponse, parseRequest, requireUserId } from "@/lib/http";
import { NotFoundError } from "@/lib/db/access";
import { RetrievalError } from "@/lib/retrieval/errors";
import { retrievalFilterInputSchema } from "@/lib/retrieval/filters/schema";

const paramsSchema = z.object({ id: z.uuid() });
const querySchema = z.object({ organizationId: z.uuid() });
const bodySchema = z.object({
  content: z.string().trim().min(1).max(4000),
  topK: z.number().int().positive().max(20).optional(),
  documentId: z.uuid().optional(),
  filters: retrievalFilterInputSchema.optional(),
  retrievalMode: z.enum(["hybrid", "dense", "keyword"]).optional(),
  rerank: z.boolean().optional(),
  mmr: z.boolean().optional(),
  persistUserMessage: z.boolean().default(true),
});

interface RouteContext {
  params: Promise<{ id: string }>;
}

function sse(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

export async function POST(request: Request, context: RouteContext) {
  await connection();
  let userId = "";
  let organizationId = "";
  let conversationId = "";
  let knowledgeBaseId = "";

  try {
    userId = await requireUserId();
    const { id } = await context.params;
    conversationId = parseRequest(paramsSchema, { id }).id;
    const params = Object.fromEntries(new URL(request.url).searchParams.entries());
    const query = parseRequest(querySchema, params);
    organizationId = query.organizationId;

    const conversation = await loadConversationHistory({
      organizationId,
      userId,
      conversationId,
    });
    if (!conversation) {
      throw new NotFoundError("Conversation not found in this organization");
    }
    knowledgeBaseId = conversation.knowledgeBaseId;
    const history = conversation.messages;

    const body = parseRequest(bodySchema, await request.json());

    if (body.persistUserMessage) {
      await createMessage(organizationId, userId, {
        conversationId,
        role: "USER",
        content: body.content,
      });
    }

    if (conversation.title === "New conversation") {
      await prisma.conversation.update({
        where: { id: conversationId },
        data: { title: body.content.slice(0, 80) },
      });
    }

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const encoder = new TextEncoder();
        let closed = false;
        const send = (event: string, data: unknown) => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(sse(event, data)));
          } catch {
            closed = true;
          }
        };

        const controllerAbort = new AbortController();
        const onAbort = () => controllerAbort.abort();
        request.signal.addEventListener("abort", onAbort, { once: true });

        let displayedLength = 0;
        let raw = "";

        try {
          const result = await generateGroundedAnswer({
            userId,
            knowledgeBaseId,
            query: body.content,
            documentId: body.documentId,
            filters: body.filters,
            topK: body.topK,
            retrievalMode: body.retrievalMode,
            rerank: body.rerank,
            mmr: body.mmr,
            history,
            abortSignal: controllerAbort.signal,
            onToken: (text) => {
              raw += text;
              const extracted = extractAnswerDelta(raw, displayedLength);
              if (extracted.delta) {
                displayedLength = extracted.displayedLength;
                send("token", { text: extracted.delta });
              }
            },
            overrides: {
              retrieve: (input) =>
                (async () => {
                  const { hybridRetrieve } = await import("@/lib/retrieval/hybrid");
                  return hybridRetrieve(input);
                })(),
              retrieveMany: (input, queries) =>
                (async () => {
                  const { multiQueryHybridRetrieve } = await import(
                    "@/lib/retrieval/multi-query"
                  );
                  return multiQueryHybridRetrieve(
                    { ...input, queries },
                    { maxQueries: queries.length },
                  );
                })(),
            },
          });

          const assistantMessage = await createMessage(organizationId, userId, {
            conversationId,
            role: "ASSISTANT",
            content: result.answer,
          });

          const persistedCitations: Array<{
            id: string;
            chunkId: string;
            documentId: string;
            documentName: string;
            pageNumber: number | null;
            quotedText: string | null;
          }> = [];
          for (const citation of result.citations) {
            try {
              const created = await createCitation(organizationId, userId, {
                messageId: assistantMessage.id,
                documentId: citation.documentId,
                chunkId: citation.chunkId,
                pageNumber: citation.pageNumber ?? null,
                quotedText: citation.quote ?? null,
              });
              persistedCitations.push({
                id: created.id,
                chunkId: citation.chunkId,
                documentId: citation.documentId,
                documentName: citation.documentName,
                pageNumber: citation.pageNumber ?? null,
                quotedText: citation.quote ?? null,
              });
            } catch {
              // Citation persistence failure should not corrupt the answer.
            }
          }

          send("citations", { citations: persistedCitations });
          send("done", {
            messageId: assistantMessage.id,
            conversationId,
            insufficientContext: result.insufficientContext,
          });
        } catch (error) {
          if (controllerAbort.signal.aborted) {
            return;
          } else if (error instanceof RetrievalError) {
            const message =
              error.code === "INVALID_QUERY" || error.code === "INVALID_CONFIG"
                ? error.message
                : error.code === "UNAUTHORIZED"
                  ? "You do not have access to these documents."
                  : "Document retrieval is temporarily unavailable.";
            send("error", { message });
          } else {
            const message =
              error instanceof Error ? error.message.slice(0, 300) : "Generation failed";
            send("error", { message });
          }
        } finally {
          request.signal.removeEventListener("abort", onAbort);
          closed = true;
          try {
            controller.close();
          } catch {
            return;
          }
        }
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
