"use client";

import { upload } from "@vercel/blob/client";
import { useCallback, useEffect, useRef, useState } from "react";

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

type DocumentStatus =
  | "PENDING"
  | "UPLOADED"
  | "QUEUED"
  | "RETRYING"
  | "PROCESSING"
  | "EXTRACTED"
  | "CHUNKING"
  | "CHUNKED"
  | "EMBEDDING"
  | "EMBEDDED"
  | "INDEXING"
  | "INDEXED"
  | "COMPLETED"
  | "DELETING"
  | "DELETED"
  | "FAILED";

interface DocumentItem {
  id: string;
  name: string;
  originalFilename: string;
  mimeType: string;
  fileSize: number;
  status: DocumentStatus;
  errorMessage: string | null;
  failureReason: string | null;
  retryCount: number;
  attemptCount: number;
  totalChunks: number;
  indexedChunks: number;
  durationMs: number | null;
  createdAt: string;
}

interface UploadConfig {
  maxUploadSizeBytes: number;
  supportedExtensions: string[];
}

interface AuthorizationResult {
  documentId: string;
  pathname: string;
  mimeType: string;
}

interface UploadEntry {
  id: string;
  name: string;
  progress: number;
  state: "authorizing" | "uploading" | "done" | "error";
  error?: string;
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
  if (!response.ok) {
    throw new Error(readApiError(data));
  }
  return data as T;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function statusClass(status: DocumentStatus): string {
  switch (status) {
    case "EXTRACTED":
    case "CHUNKED":
    case "EMBEDDED":
    case "INDEXED":
    case "COMPLETED":
      return "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300";
    case "UPLOADED":
    case "QUEUED":
    case "RETRYING":
    case "PROCESSING":
    case "CHUNKING":
    case "EMBEDDING":
    case "INDEXING":
    case "DELETING":
      return "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300";
    case "FAILED":
      return "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300";
    default:
      return "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300";
  }
}

const ACTIVE_STATUSES = new Set<DocumentStatus>([
  "PENDING",
  "UPLOADED",
  "QUEUED",
  "RETRYING",
  "PROCESSING",
  "EXTRACTED",
  "CHUNKING",
  "CHUNKED",
  "EMBEDDING",
  "EMBEDDED",
  "INDEXING",
  "INDEXED",
]);

function statusLabel(status: DocumentStatus): string {
  if (status === "UPLOADED" || status === "PENDING") return "Uploaded";
  if (status === "QUEUED") return "Queued";
  if (status === "RETRYING") return "Retrying";
  if (status === "CHUNKING" || status === "EMBEDDING" || status === "INDEXING") {
    return "Processing";
  }
  return status;
}

export default function DocumentManager() {
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [organizationId, setOrganizationId] = useState("");
  const [knowledgeBases, setKnowledgeBases] = useState<KnowledgeBase[]>([]);
  const [knowledgeBaseId, setKnowledgeBaseId] = useState("");
  const [newKnowledgeBaseName, setNewKnowledgeBaseName] = useState("");
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [config, setConfig] = useState<UploadConfig | null>(null);
  const [uploads, setUploads] = useState<UploadEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [deletingId, setDeletingId] = useState("");
  const [retryingId, setRetryingId] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const refreshDocuments = useCallback(async (org: string, kb: string) => {
    if (!org || !kb) {
      setDocuments([]);
      return;
    }
    const result = await apiFetch<{ documents: DocumentItem[] }>(
      `/api/documents?organizationId=${encodeURIComponent(org)}&knowledgeBaseId=${encodeURIComponent(kb)}`,
    );
    setDocuments(result.documents);
  }, []);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const [orgResult, configResult] = await Promise.all([
          apiFetch<{ organizations: Organization[] }>("/api/organizations"),
          apiFetch<UploadConfig>("/api/documents/config"),
        ]);
        if (!active) return;
        setOrganizations(orgResult.organizations);
        setConfig(configResult);
        const first = orgResult.organizations[0];
        if (first) setOrganizationId(first.id);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Failed to load");
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    setKnowledgeBases([]);
    setKnowledgeBaseId("");
    setDocuments([]);
    if (!organizationId) return;

    async function load() {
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
    setError("");
    if (!organizationId || !knowledgeBaseId) return;
    void refreshDocuments(organizationId, knowledgeBaseId).catch((cause: unknown) => {
      if (active) setError(cause instanceof Error ? cause.message : "Failed to load documents");
    });
    return () => {
      active = false;
    };
  }, [organizationId, knowledgeBaseId, refreshDocuments]);

  const hasActiveDocuments = documents.some(
    (document) =>
      ACTIVE_STATUSES.has(document.status) || document.status === "DELETING",
  );

  useEffect(() => {
    if (!organizationId || !knowledgeBaseId || !hasActiveDocuments) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void refreshDocuments(organizationId, knowledgeBaseId).catch(() => undefined);
    }, 1500);
    return () => clearInterval(timer);
  }, [hasActiveDocuments, organizationId, knowledgeBaseId, refreshDocuments]);

  async function handleFiles(files: File[]) {
    setError("");
    setNotice("");
    if (!organizationId || !knowledgeBaseId) {
      setError("Select an organization and a knowledge base first.");
      return;
    }
    if (!config) return;

    for (const file of files) {
      const extension = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
      const entry: UploadEntry = {
        id: crypto.randomUUID(),
        name: file.name,
        progress: 0,
        state: "authorizing",
      };
      setUploads((current) => [entry, ...current]);

      if (!config.supportedExtensions.includes(extension)) {
        setUploads((current) =>
          current.map((item) =>
            item.id === entry.id
              ? { ...item, state: "error", error: "Unsupported file type" }
              : item,
          ),
        );
        continue;
      }
      if (file.size === 0) {
        setUploads((current) =>
          current.map((item) =>
            item.id === entry.id
              ? { ...item, state: "error", error: "File is empty" }
              : item,
          ),
        );
        continue;
      }
      if (file.size > config.maxUploadSizeBytes) {
        setUploads((current) =>
          current.map((item) =>
            item.id === entry.id
              ? { ...item, state: "error", error: "File is too large" }
              : item,
          ),
        );
        continue;
      }

      try {
        const authorization = await apiFetch<AuthorizationResult>(
          "/api/documents/authorize",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              organizationId,
              knowledgeBaseId,
              filename: file.name,
              mimeType: file.type,
              size: file.size,
            }),
          },
        );

        setUploads((current) =>
          current.map((item) =>
            item.id === entry.id ? { ...item, state: "uploading" } : item,
          ),
        );

        await upload(authorization.pathname, file, {
          access: "private",
          handleUploadUrl: "/api/blob/upload",
          contentType: authorization.mimeType,
          clientPayload: JSON.stringify({ documentId: authorization.documentId }),
          onUploadProgress: ({ percentage }) => {
            setUploads((current) =>
              current.map((item) =>
                item.id === entry.id
                  ? { ...item, progress: Math.round(percentage) }
                  : item,
              ),
            );
          },
        });

        setUploads((current) =>
          current.map((item) =>
            item.id === entry.id
              ? { ...item, state: "done", progress: 100 }
              : item,
          ),
        );
        let queued = true;
        try {
          await apiFetch("/api/documents/ingest", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              organizationId,
              documentId: authorization.documentId,
            }),
          });
        } catch {
          queued = false;
        }
        await refreshDocuments(organizationId, knowledgeBaseId);
        setNotice(
          queued
            ? `${file.name} uploaded and queued for processing.`
            : `${file.name} uploaded but not queued. Use Retry to try again.`,
        );
      } catch (cause) {
        setUploads((current) =>
          current.map((item) =>
            item.id === entry.id
              ? {
                  ...item,
                  state: "error",
                  error: cause instanceof Error ? cause.message : "Upload failed",
                }
              : item,
          ),
        );
      }
    }
  }

  async function createKnowledgeBase() {
    setError("");
    if (!organizationId || newKnowledgeBaseName.trim().length === 0) return;
    try {
      const result = await apiFetch<{ knowledgeBase: KnowledgeBase }>(
        "/api/knowledge-bases",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            organizationId,
            name: newKnowledgeBaseName.trim(),
          }),
        },
      );
      setKnowledgeBases((current) => [...current, result.knowledgeBase]);
      setKnowledgeBaseId(result.knowledgeBase.id);
      setNewKnowledgeBaseName("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create knowledge base");
    }
  }

  async function deleteDocument(documentId: string) {
    if (!organizationId || deletingId || !window.confirm("Delete this document?")) return;
    setError("");
    setDeletingId(documentId);
    try {
      await apiFetch(
        `/api/documents/${documentId}?organizationId=${encodeURIComponent(organizationId)}`,
        { method: "DELETE" },
      );
      await refreshDocuments(organizationId, knowledgeBaseId);
      setNotice("Document deleted.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Delete failed");
    } finally {
      setDeletingId("");
    }
  }

  async function retryDocument(documentId: string) {
    if (!organizationId || retryingId) return;
    setError("");
    setRetryingId(documentId);
    try {
      const status = await apiFetch<{ document: { status: DocumentStatus } }>(
        `/api/documents/${documentId}/status?organizationId=${encodeURIComponent(organizationId)}`,
      );
      if (status.document.status === "COMPLETED") {
        await refreshDocuments(organizationId, knowledgeBaseId);
        setNotice("This document is already completed and ready to chat with.");
        return;
      }
      await apiFetch(`/api/documents/${documentId}/retry?organizationId=${encodeURIComponent(organizationId)}`, {
        method: "POST",
      });
      await refreshDocuments(organizationId, knowledgeBaseId);
      setNotice("Document queued for another processing attempt.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Retry failed");
    } finally {
      setRetryingId("");
    }
  }

  if (loading) {
    return <p className="text-zinc-500">Loading documents…</p>;
  }

  const supported = config?.supportedExtensions.join(", ") ?? ".pdf, .docx, .txt, .md";

  return (
    <div className="flex flex-col">
      <div className="grid gap-4 border-b border-zinc-200 pb-6 dark:border-white/10 sm:grid-cols-2">
        <label className="flex flex-col gap-2 text-sm">
          Organization
          <select
            className="rounded-lg border border-zinc-300 bg-transparent px-3 py-2 dark:border-zinc-700"
            value={organizationId}
            onChange={(event) => setOrganizationId(event.target.value)}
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
            disabled={!organizationId}
          >
            <option value="">Select a knowledge base</option>
            {knowledgeBases.map((knowledgeBase) => (
              <option key={knowledgeBase.id} value={knowledgeBase.id}>
                {knowledgeBase.name}
              </option>
            ))}
          </select>
        </label>
        <div className="flex gap-2 sm:col-span-2">
          <input
            className="flex-1 rounded-lg border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700"
            placeholder="New knowledge base name"
            value={newKnowledgeBaseName}
            onChange={(event) => setNewKnowledgeBaseName(event.target.value)}
            disabled={!organizationId}
          />
          <button
            type="button"
            className="rounded-lg border border-zinc-300 px-4 py-2 text-sm font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900"
            onClick={() => void createKnowledgeBase()}
            disabled={!organizationId || newKnowledgeBaseName.trim().length === 0}
          >
            Create knowledge base
          </button>
        </div>
      </div>

      <section className="border-b border-zinc-200 py-6 dark:border-white/10">
        <h2 className="mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-zinc-500">
          Upload files
        </h2>
        <div
          className={`flex flex-col items-center gap-3 rounded-lg border-2 border-dashed px-3 py-8 text-center transition sm:px-4 sm:py-10 ${
            isDragging
              ? "border-purple-500 bg-purple-50 dark:bg-purple-950/30"
              : "border-zinc-300 dark:border-zinc-700"
          }`}
          onDragOver={(event) => {
            event.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setIsDragging(false);
            void handleFiles(Array.from(event.dataTransfer.files));
          }}
        >
          <p className="font-medium">Drop documents here to upload</p>
          <p className="text-sm text-zinc-500">
            Supported: {supported} · Max {config ? formatBytes(config.maxUploadSizeBytes) : "100 MB"} per file
          </p>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={supported}
            className="hidden"
            onChange={(event) => {
              void handleFiles(Array.from(event.target.files ?? []));
              event.target.value = "";
            }}
          />
          <button
            type="button"
            className="rounded-full bg-purple-700 px-5 py-2 text-sm font-medium text-white hover:bg-purple-800 disabled:opacity-50"
            onClick={() => fileInputRef.current?.click()}
            disabled={!organizationId || !knowledgeBaseId}
          >
            Choose files
          </button>
        </div>

        {uploads.length > 0 && (
          <ul className="mt-4 flex flex-col gap-2">
            {uploads.map((uploadItem) => (
              <li key={uploadItem.id} className="rounded-lg bg-zinc-50 p-3 text-sm dark:bg-white/5">
                <div className="flex justify-between gap-3">
                  <span className="truncate">{uploadItem.name}</span>
                  <span className="shrink-0 text-zinc-500">
                    {uploadItem.state === "error"
                      ? uploadItem.error
                      : uploadItem.state === "done"
                        ? "Uploaded"
                        : uploadItem.state === "authorizing"
                          ? "Preparing…"
                          : `${uploadItem.progress}%`}
                  </span>
                </div>
                {uploadItem.state === "uploading" && (
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                    <div
                      className="h-full bg-purple-600 transition-all"
                      style={{ width: `${uploadItem.progress}%` }}
                    />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="py-6">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Documents</h2>
          <button
            type="button"
            className="rounded-lg border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900"
            onClick={() => {
              if (organizationId && knowledgeBaseId) {
                void refreshDocuments(organizationId, knowledgeBaseId).catch(
                  (cause: unknown) =>
                    setError(cause instanceof Error ? cause.message : "Refresh failed"),
                );
              }
            }}
          >
            Refresh status
          </button>
        </div>
        {error && <p role="alert" className="mb-3 rounded-lg bg-red-100 p-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{error}</p>}
        {notice && <p role="status" aria-live="polite" className="mb-3 rounded-lg bg-emerald-100 p-3 text-sm text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">{notice}</p>}
        {documents.length === 0 ? (
          <p className="py-8 text-center text-sm text-zinc-500">
            No documents yet. Upload a file to get started.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-xs sm:text-sm">
              <thead className="text-zinc-500">
                <tr>
                  <th className="pb-3">Filename</th>
                  <th className="pb-3">Type</th>
                  <th className="pb-3">Size</th>
                  <th className="pb-3">Uploaded</th>
                  <th className="pb-3">Status</th>
                  <th className="pb-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {documents.map((document) => (
                  <tr key={document.id} className="border-t border-zinc-200 dark:border-zinc-800">
                    <td className="py-3 pr-4">
                      <p className="font-medium">{document.name}</p>
                      {(document.failureReason || document.errorMessage) && (
                        <p className="text-xs text-red-600">
                          {document.failureReason || document.errorMessage}
                        </p>
                      )}
                      {document.retryCount > 0 && (
                        <p className="text-xs text-zinc-500">
                          {document.retryCount} retr{document.retryCount === 1 ? "y" : "ies"} · attempt {document.attemptCount}
                        </p>
                      )}
                      {document.status === "COMPLETED" && document.totalChunks > 0 && (
                        <p className="text-xs text-zinc-500">
                          {document.indexedChunks}/{document.totalChunks} chunks indexed
                        </p>
                      )}
                    </td>
                    <td className="py-3 pr-4 text-zinc-500">{document.originalFilename.split(".").pop()?.toUpperCase()}</td>
                    <td className="py-3 pr-4 text-zinc-500">{formatBytes(document.fileSize)}</td>
                    <td className="py-3 pr-4 text-zinc-500">
                      {new Date(document.createdAt).toLocaleString()}
                    </td>
                    <td className="py-3 pr-4">
                      <span
                        role="status"
                        aria-live="polite"
                        className={`rounded-full px-2 py-1 text-xs font-medium ${statusClass(document.status)}`}
                      >
                        {statusLabel(document.status)}
                      </span>
                    </td>
                    <td className="py-3 text-right">
                      <div className="flex justify-end gap-2 sm:gap-3">
                        {(document.status === "FAILED" ||
                          document.status === "UPLOADED" ||
                          document.status === "PENDING" ||
                          document.status === "QUEUED") && (
                          <button
                            type="button"
                            className="text-emerald-600 hover:underline dark:text-emerald-400 disabled:opacity-50"
                            onClick={() => void retryDocument(document.id)}
                            disabled={retryingId === document.id}
                          >
                            {retryingId === document.id ? "Retrying…" : "Retry"}
                          </button>
                        )}
                        <a
                          className="text-emerald-600 hover:underline dark:text-emerald-400"
                          href={`/api/documents/${document.id}/download?organizationId=${encodeURIComponent(organizationId)}`}
                        >
                          Download
                        </a>
                        <button
                          type="button"
                          className="text-red-700 hover:underline dark:text-red-300 disabled:opacity-50"
                          onClick={() => void deleteDocument(document.id)}
                          disabled={deletingId === document.id}
                        >
                          {deletingId === document.id ? "Deleting…" : "Delete"}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
