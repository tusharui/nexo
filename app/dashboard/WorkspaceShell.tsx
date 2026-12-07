"use client";

import { useSearchParams } from "next/navigation";
import { useState } from "react";
import ChatInterface from "@/app/chat/ChatInterface";
import DocumentManager from "./DocumentManager";

type View = "documents" | "chat";

function FileIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-4 w-4" aria-hidden="true">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6Zm0 0v6h6M8 13h8m-8 4h5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ChatIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-4 w-4" aria-hidden="true">
      <path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 9 9 0 0 1-4-.9L3 21l1.9-4.6A8.4 8.4 0 0 1 4 11.5 8.5 8.5 0 0 1 12.5 3 8.5 8.5 0 0 1 21 11.5Z" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function WorkspaceShell() {
  const searchParams = useSearchParams();
  const [view, setView] = useState<View>(
    searchParams.get("tab") === "chat" ? "chat" : "documents",
  );

  const items: Array<{ id: View; label: string; description: string; icon: React.ReactNode }> = [
    { id: "documents", label: "Documents", description: "Upload and manage files", icon: <FileIcon /> },
    { id: "chat", label: "Chat", description: "Ask your knowledge base", icon: <ChatIcon /> },
  ];

  return (
    <div className="flex h-[calc(100dvh-4rem)] flex-col overflow-hidden md:flex-row">
      <aside className="flex shrink-0 flex-col gap-1 overflow-y-auto border-b border-zinc-200 bg-zinc-50/50 p-4 dark:border-white/10 dark:bg-white/[0.02] md:w-64 md:border-b-0 md:border-r md:p-6 md:overflow-hidden">
        <div className="mb-6 hidden md:block">
          <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-emerald-600 dark:text-emerald-400">
            Workspace
          </p>
          <h2 className="mt-2 text-xl font-semibold tracking-tight text-zinc-900 dark:text-white">
            Your knowledge
          </h2>
          <p className="mt-1 text-xs leading-5 text-zinc-500">
            Upload files and ask questions about them
          </p>
        </div>
        <nav className="flex gap-2 md:flex-col md:gap-1" aria-label="Workspace navigation">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setView(item.id)}
              aria-current={view === item.id ? "page" : undefined}
              className={`flex flex-1 items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium transition md:flex-none ${
                view === item.id
                  ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/5 dark:hover:text-white"
              }`}
            >
              <span className={view === item.id ? "text-emerald-600 dark:text-emerald-400" : ""}>
                {item.icon}
              </span>
              <span>
                <span className="block">{item.label}</span>
                <span className="hidden text-[11px] font-normal text-zinc-500 md:block">
                  {item.description}
                </span>
              </span>
            </button>
          ))}
        </nav>
        <p className="mt-auto hidden pt-8 text-xs text-zinc-400 md:block">Nexo private workspace</p>
      </aside>

      <main
        className={`flex min-h-0 min-w-0 flex-1 flex-col px-4 py-4 sm:px-8 sm:py-6 ${
          view === "chat" ? "overflow-hidden" : "overflow-y-auto"
        }`}
      >
        {view === "documents" ? <DocumentManager /> : <ChatInterface />}
      </main>
    </div>
  );
}
