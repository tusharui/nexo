"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import SourceReference from "./SourceReference";

interface Organization {
  id: string;
  name: string;
  slug: string;
}

interface KnowledgeBase {
  id: string;
  name: string;
  description: string | null;
}

interface Citation {
  id?: string;
  chunkId: string;
  documentId: string;
  documentName?: string;
  document?: {
    id: string;
    name: string;
    mimeType: string;
  };
  pageNumber?: number | null;
  quotedText?: string | null;
}

interface ChatMessage {
  id: string;
  role: "USER" | "ASSISTANT";
  content: string;
  citations?: Citation[];
  streaming?: boolean;
}

const STARTER_PROMPTS = [
  "Summarize the main points of this document",
  "What are the key takeaways",
  "List the important terms and definitions",
  "What can I ask about this document",
];

interface ChatDocument {
  id: string;
  name: string;
  status: string;
  totalChunks: number;
  indexedChunks: number;
}

interface Conversation {
  id: string;
  title: string;
  knowledgeBaseId: string;
  messages: Array<{
    id: string;
    role: "USER" | "ASSISTANT";
    content: string;
    citations: Citation[];
  }>;
}

function renderAnswer(content: string, citations: Citation[] | undefined, onSelect: (citation: Citation) => void) {
  return content.split(/(\[\d+\])/g).map((part, index) => {
    const match = /^\[(\d+)\]$/.exec(part);
    if (match) {
      const citation = citations?.[Number(match[1]) - 1];
      if (citation) {
        return (
          <button
            key={index}
            type="button"
            className="mx-0.5 rounded bg-emerald-500/20 px-1 text-xs font-medium text-emerald-700 hover:bg-emerald-500/30 dark:text-emerald-300"
            onClick={() => onSelect(citation)}
          >
            {part}
          </button>
        );
      }
    }
    return <span key={index}>{part}</span>;
  });
}

function readApiError(data: unknown): string {
  if (typeof data === "object" && data !== null && "error" in data) {
    const error = (data as { error: unknown }).error;
    if (typeof error === "object" && error !== null && "message" in error) {
      const message = (error as { message: unknown }).message;
      if (typeof message === "string") return message;
    }
  }
  return "Request failed";
}

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: "no-store" });
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error(readApiError(data));
  return data as T;
}

async function readSse(
  response: Response,
  onEvent: (event: string, data: unknown) => void,
) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Streaming is not supported");
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let boundary = buffer.indexOf("\n\n");
    while (boundary !== -1) {
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      boundary = buffer.indexOf("\n\n");

      let eventName = "message";
      let data = "";
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) eventName = line.slice(6).trim();
        else if (line.startsWith("data:")) data += line.slice(5).trim();
      }
      if (data) {
        try {
          onEvent(eventName, JSON.parse(data));
        } catch {
          throw new Error("Received an invalid stream event");
        }
      }
    }
  }
}

export default function ChatInterface() {
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [organizationId, setOrganizationId] = useState("");
  const [knowledgeBases, setKnowledgeBases] = useState<KnowledgeBase[]>([]);
  const [knowledgeBaseId, setKnowledgeBaseId] = useState("");
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [documents, setDocuments] = useState<ChatDocument[]>([]);
  const [selectedDocumentId, setSelectedDocumentId] = useState("");
  const [conversationId, setConversationId] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [error, setError] = useState("");
  const [retryContent, setRetryContent] = useState("");
  const [autoScroll, setAutoScroll] = useState(true);
  const [selectedCitation, setSelectedCitation] = useState<Citation | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const loadConversations = useCallback(async (org: string, kb: string) => {
    if (!org || !kb) {
      setConversations([]);
      return;
    }
    const result = await apiFetch<{ conversations: Conversation[] }>(
      `/api/conversations?organizationId=${encodeURIComponent(org)}&knowledgeBaseId=${encodeURIComponent(kb)}`,
    );
    setConversations(result.conversations);
  }, []);

  const loadConversation = useCallback(async (org: string, id: string) => {
    const result = await apiFetch<{ conversation: Conversation }>(
      `/api/conversations/${id}?organizationId=${encodeURIComponent(org)}`,
    );
    setMessages(
      result.conversation.messages.map((message) => ({
        id: message.id,
        role: message.role,
        content: message.content,
        citations: message.citations.map((citation) => ({
          id: citation.id,
          chunkId: citation.chunkId,
          documentId: citation.documentId,
          documentName: citation.documentName ?? citation.document?.name,
          pageNumber: citation.pageNumber,
          quotedText: citation.quotedText,
        })),
      })),
    );
  }, []);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const result = await apiFetch<{ organizations: Organization[] }>("/api/organizations");
        if (!active) return;
        setOrganizations(result.organizations);
        const first = result.organizations[0];
        if (first) setOrganizationId(first.id);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Failed to load organizations");
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    if (!organizationId) return;

    async function load() {
      setKnowledgeBases([]);
      setKnowledgeBaseId("");
      setConversations([]);
      setConversationId("");
      setMessages([]);
      try {
        const result = await apiFetch<{ knowledgeBases: KnowledgeBase[] }>(
          `/api/knowledge-bases?organizationId=${encodeURIComponent(organizationId)}`,
        );
        if (!active) return;
        setKnowledgeBases(result.knowledgeBases);
        const first = result.knowledgeBases[0];
        if (first) setKnowledgeBaseId(first.id);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Failed to load knowledge bases");
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [organizationId]);

  useEffect(() => {
    let active = true;
    if (!organizationId || !knowledgeBaseId) return;

    async function load() {
      setConversations([]);
      setConversationId("");
      setMessages([]);
      try {
        await loadConversations(organizationId, knowledgeBaseId);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Failed to load conversations");
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [organizationId, knowledgeBaseId, loadConversations]);

  useEffect(() => {
    let active = true;
    setDocuments([]);
    setSelectedDocumentId("");
    if (!organizationId || !knowledgeBaseId) return;

    async function load() {
      try {
        const result = await apiFetch<{ documents: ChatDocument[] }>(
          `/api/documents?organizationId=${encodeURIComponent(organizationId)}&knowledgeBaseId=${encodeURIComponent(knowledgeBaseId)}`,
        );
        if (active) setDocuments(result.documents);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Failed to load documents");
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [organizationId, knowledgeBaseId]);

  useEffect(() => {
    if (autoScroll) bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, autoScroll]);

  async function createConversation() {
    if (!organizationId || !knowledgeBaseId) return;
    setError("");
    try {
      const result = await apiFetch<{ conversation: Conversation }>("/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId,
          knowledgeBaseId,
          title: "New conversation",
        }),
      });
      setConversationId(result.conversation.id);
      setMessages([]);
      await loadConversations(organizationId, knowledgeBaseId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create conversation");
    }
  }

  async function selectConversation(id: string) {
    if (!organizationId) return;
    setError("");
    setConversationId(id);
    try {
      await loadConversation(organizationId, id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load conversation");
    }
  }

  async function sendMessage(content: string, persistUserMessage = true) {
    const trimmed = content.trim();
    if (!trimmed || !organizationId || !knowledgeBaseId || isStreaming) return;

    setError("");
    setRetryContent("");
    if (persistUserMessage) setInput("");

    const assistantId = crypto.randomUUID();
    setMessages((current) => [
      ...current,
      ...(persistUserMessage ? [{ id: crypto.randomUUID(), role: "USER" as const, content: trimmed }] : []),
      { id: assistantId, role: "ASSISTANT" as const, content: "", streaming: true, citations: [] },
    ]);

    setIsStreaming(true);
    const controller = new AbortController();
    abortRef.current = controller;

    let conversation = conversationId;
    try {
      if (!conversation) {
        const result = await apiFetch<{ conversation: Conversation }>("/api/conversations", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            organizationId,
            knowledgeBaseId,
            title: trimmed.slice(0, 80),
          }),
        });
        conversation = result.conversation.id;
        setConversationId(conversation);
        await loadConversations(organizationId, knowledgeBaseId);
      }

      const response = await fetch(
        `/api/conversations/${conversation}/messages/stream?organizationId=${encodeURIComponent(organizationId)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            content: trimmed,
            persistUserMessage,
            ...(selectedDocumentId ? { documentId: selectedDocumentId } : {}),
          }),
          signal: controller.signal,
        },
      );

      if (!response.ok) {
        const data: unknown = await response.json().catch(() => null);
        throw new Error(readApiError(data));
      }

      await readSse(response, (event, data) => {
        if (event === "token" && typeof data === "object" && data !== null && "text" in data) {
          const text = (data as { text: unknown }).text;
          if (typeof text === "string") {
            setMessages((current) =>
              current.map((message) =>
                message.id === assistantId
                  ? { ...message, content: message.content + text }
                  : message,
              ),
            );
          }
        } else if (event === "citations" && typeof data === "object" && data !== null && "citations" in data) {
          const citations = (data as { citations: unknown }).citations;
          if (Array.isArray(citations)) {
            setMessages((current) =>
              current.map((message) =>
                message.id === assistantId
                  ? { ...message, citations: citations as Citation[] }
                  : message,
              ),
            );
          }
        } else if (event === "error" && typeof data === "object" && data !== null && "message" in data) {
          const message = (data as { message: unknown }).message;
          if (typeof message === "string") setError(message);
        }
      });

      await loadConversation(organizationId, conversation);
    } catch (cause) {
      if (controller.signal.aborted) {
        setError("Generation stopped.");
      } else {
        setError(cause instanceof Error ? cause.message : "Generation failed");
        setRetryContent(trimmed);
        setInput(trimmed);
      }
      setMessages((current) =>
        current.map((message) =>
          message.id === assistantId ? { ...message, streaming: false } : message,
        ),
      );
    } finally {
      setIsStreaming(false);
      abortRef.current = null;
      setMessages((current) =>
        current.map((message) =>
          message.id === assistantId ? { ...message, streaming: false } : message,
        ),
      );
    }
  }

  function stopGeneration() {
    abortRef.current?.abort();
  }

  function retryLast() {
    if (!retryContent) return;
    void sendMessage(retryContent, false);
  }

  async function copyMessage(content: string) {
    try {
      await navigator.clipboard.writeText(content);
    } catch {
      setError("Could not copy the response");
    }
  }

  const canSend = Boolean(organizationId && knowledgeBaseId && input.trim() && !isStreaming);
  const selectedDocument = documents.find((document) => document.id === selectedDocumentId);

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 sm:gap-4">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-2 text-sm">
          Organization
          <select
            className="rounded-lg border border-zinc-300 bg-transparent px-3 py-2 dark:border-zinc-700"
            value={organizationId}
            onChange={(event) => setOrganizationId(event.target.value)}
            disabled={isStreaming}
          >
            <option value="">Select an organization</option>
            {organizations.map((organization) => (
              <option key={organization.id} value={organization.id}>
                {organization.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-2 text-sm">
          Knowledge base
          <select
            className="rounded-lg border border-zinc-300 bg-transparent px-3 py-2 dark:border-zinc-700"
            value={knowledgeBaseId}
            onChange={(event) => setKnowledgeBaseId(event.target.value)}
            disabled={isStreaming || !organizationId}
          >
            <option value="">Select a knowledge base</option>
            {knowledgeBases.map((knowledgeBase) => (
              <option key={knowledgeBase.id} value={knowledgeBase.id}>
                {knowledgeBase.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[220px_1fr]">
        <aside className="flex max-h-64 flex-col gap-3 overflow-y-auto border-b border-zinc-200 pb-4 dark:border-white/10 sm:max-h-80 lg:max-h-none lg:border-b-0 lg:border-r lg:pb-0 lg:pr-4">
          <button
            type="button"
            className="rounded-lg bg-emerald-500 px-3 py-2 text-sm font-semibold text-black hover:bg-emerald-400 disabled:opacity-50"
            onClick={() => void createConversation()}
            disabled={isStreaming || !organizationId || !knowledgeBaseId}
          >
            New conversation
          </button>
          <div>
            <p className="mb-1 px-2 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Documents
            </p>
            {documents.length === 0 ? (
              <p className="px-2 py-1 text-xs text-zinc-500">No documents yet</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {documents.map((document) => (
                  <li key={document.id}>
                    <button
                      type="button"
                      className={`w-full rounded-lg px-2 py-1.5 text-left text-xs transition ${
                        selectedDocumentId === document.id
                          ? "border-l-2 border-emerald-500 pl-1.5 text-emerald-700 dark:text-emerald-300"
                          : "hover:bg-zinc-100 dark:hover:bg-zinc-900"
                      }`}
                      onClick={() =>
                        setSelectedDocumentId((current) =>
                          current === document.id ? "" : document.id,
                        )
                      }
                      disabled={isStreaming}
                      title={document.name}
                    >
                      <span className="block truncate font-medium">{document.name}</span>
                      <span className="text-[10px] text-zinc-500">
                        {document.status === "COMPLETED"
                          ? `${document.indexedChunks}/${document.totalChunks} chunks ready`
                          : document.status.toLowerCase()}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <p className="mb-1 px-2 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Conversations
            </p>
            {conversations.length === 0 ? (
              <p className="py-4 text-center text-xs text-zinc-500">No conversations yet.</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {conversations.map((conversation) => (
                  <li key={conversation.id}>
                    <button
                      type="button"
                      className={`w-full rounded-lg px-3 py-2 text-left text-sm ${
                        conversation.id === conversationId
                          ? "border-l-2 border-emerald-500 pl-1.5 text-emerald-700 dark:text-emerald-300"
                          : "hover:bg-zinc-100 dark:hover:bg-zinc-900"
                      }`}
                      onClick={() => void selectConversation(conversation.id)}
                      disabled={isStreaming}
                    >
                      {conversation.title}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>

        <section className="flex min-h-0 min-w-0 flex-col">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-zinc-200 px-1 pb-3 dark:border-white/10">
            <div>
              <h2 className="text-sm font-semibold">Conversation</h2>
              <p className="text-xs text-zinc-500">
                {selectedDocument
                  ? `Asking about ${selectedDocument.name}`
                  : "Searching all documents in this knowledge base"}
              </p>
            </div>
            {selectedDocument && (
              <button
                type="button"
                className="text-xs font-medium text-emerald-600 hover:underline dark:text-emerald-400"
                onClick={() => setSelectedDocumentId("")}
              >
                Clear document
              </button>
            )}
          </div>
          <div
            ref={scrollRef}
            className="min-h-0 flex-1 overflow-y-auto p-4"
            onScroll={() => {
              const element = scrollRef.current;
              if (!element) return;
              const nearBottom =
                element.scrollTop + element.clientHeight >= element.scrollHeight - 60;
              setAutoScroll(nearBottom);
            }}
          >
            {messages.length === 0 ? (
              <div className="mx-auto flex max-w-xl flex-col items-center py-12 text-center">
                <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                  Ask anything about your documents
                </p>
                <p className="mt-1 text-xs text-zinc-500">
                  Answers are grounded in your files and include citations
                </p>
                <div className="mt-6 flex flex-wrap justify-center gap-2">
                  {STARTER_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => setInput(prompt)}
                      disabled={!organizationId || !knowledgeBaseId || isStreaming}
                      className="rounded-full border border-emerald-500/25 px-3 py-1.5 text-xs text-emerald-700 transition hover:bg-emerald-500/10 disabled:opacity-50 dark:text-emerald-300"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-4">
                {messages.map((message) => (
                  <div
                    key={message.id}
                    className={`max-w-[85%] text-sm ${
                      message.role === "USER"
                        ? "self-end rounded-xl bg-emerald-500/10 px-4 py-2.5 text-emerald-900 dark:text-emerald-200"
                        : "self-start border-l-2 border-emerald-500 pl-4 text-zinc-800 dark:text-zinc-200"
                    }`}
                  >
                    <p className="whitespace-pre-wrap">
                      {renderAnswer(message.content, message.citations, setSelectedCitation)}
                    </p>
                    {message.streaming && (
                      <span
                        role="status"
                        aria-live="polite"
                        className="mt-2 inline-block h-2 w-2 animate-pulse rounded-full bg-current"
                      >
                        <span className="sr-only">Generating answer</span>
                      </span>
                    )}
                    {message.role === "ASSISTANT" && message.citations && message.citations.length > 0 && (
                      <div className="mt-3 border-t border-zinc-200 pt-3 text-xs dark:border-zinc-700">
                        <p className="mb-2 font-medium">Sources</p>
                        <ul className="flex flex-col gap-2">
                          {message.citations.map((citation, index) => (
                            <li key={`${citation.documentId}-${index}`}>
                              <a
                                className="text-emerald-600 hover:underline dark:text-emerald-400"
                                href={`/api/documents/${citation.documentId}/download?organizationId=${encodeURIComponent(organizationId)}`}
                                target="_blank"
                                rel="noreferrer"
                              >
                                {citation.documentName ?? "Document"}
                                {citation.pageNumber ? ` (page ${citation.pageNumber})` : ""}
                              </a>
                              {citation.quotedText && (
                                <p className="mt-1 text-zinc-500">“{citation.quotedText}”</p>
                              )}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {message.role === "ASSISTANT" && !message.streaming && message.content && (
                      <button
                        type="button"
                        className="mt-2 text-xs text-zinc-500 hover:underline"
                        onClick={() => void copyMessage(message.content)}
                      >
                        Copy
                      </button>
                    )}
                  </div>
                ))}
                <div ref={bottomRef} />
              </div>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="mx-4 rounded-lg bg-red-100 p-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200"
            >
              {error}
              {retryContent && (
                <button
                  type="button"
                  className="ml-3 font-medium underline"
                  onClick={() => void retryLast()}
                  disabled={isStreaming}
                >
                  Retry
                </button>
              )}
            </div>
          )}

          {selectedCitation && (
            <div className="px-4 pb-2">
              <SourceReference
                citation={selectedCitation}
                organizationId={organizationId}
                onClose={() => setSelectedCitation(null)}
              />
            </div>
          )}

          <div className="shrink-0 border-t border-zinc-200 px-1 pt-4 dark:border-white/10">
            {selectedDocumentId && (
              <div className="mb-2 flex items-center gap-2 text-xs text-zinc-500">
                <span>Asking about</span>
                <span className="truncate rounded-full bg-emerald-500/15 px-2 py-0.5 font-medium text-emerald-700 dark:text-emerald-300">
                  {documents.find((document) => document.id === selectedDocumentId)?.name ?? "Document"}
                </span>
                <button
                  type="button"
                  className="text-emerald-600 hover:underline dark:text-emerald-400"
                  onClick={() => setSelectedDocumentId("")}
                >
                  Clear
                </button>
              </div>
            )}
            <textarea
              aria-label="Question about your documents"
              className="w-full resize-none border-b border-zinc-200 bg-transparent pb-3 text-sm outline-none placeholder:text-zinc-400 dark:border-white/10"
              rows={3}
              placeholder="Ask a question about your documents…"
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void sendMessage(input);
                }
              }}
              disabled={isStreaming || !organizationId || !knowledgeBaseId}
            />
            <div className="mt-3 flex justify-end gap-2">
              {isStreaming && (
                <button
                  type="button"
                  className="rounded-lg border border-zinc-300 px-4 py-2 text-sm font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900"
                  onClick={stopGeneration}
                >
                  Stop
                </button>
              )}
              <button
                type="button"
                className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-black hover:bg-emerald-400 disabled:opacity-50"
                onClick={() => void sendMessage(input)}
                disabled={!canSend}
              >
                Send
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}