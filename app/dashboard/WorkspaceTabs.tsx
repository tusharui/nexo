"use client";

import { useSearchParams } from "next/navigation";
import { useState } from "react";
import ChatInterface from "@/app/chat/ChatInterface";
import DocumentManager from "./DocumentManager";

type Tab = "documents" | "chat";

export default function WorkspaceTabs() {
  const searchParams = useSearchParams();
  const [tab, setTab] = useState<Tab>(
    searchParams.get("tab") === "chat" ? "chat" : "documents",
  );

  const tabs: Array<{ id: Tab; label: string }> = [
    { id: "documents", label: "Documents" },
    { id: "chat", label: "Chat" },
  ];

  return (
    <div>
      <div
        role="tablist"
        aria-label="Workspace sections"
        className="mb-6 inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-zinc-50 p-1 dark:border-zinc-800 dark:bg-zinc-900"
      >
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`tab-${item.id}`}
            aria-selected={tab === item.id}
            aria-controls={`panel-${item.id}`}
            onClick={() => setTab(item.id)}
            className={`rounded-full px-4 py-1.5 text-sm font-medium transition ${
              tab === item.id
                ? "bg-emerald-500 text-black"
                : "text-zinc-600 hover:text-emerald-600 dark:text-zinc-400 dark:hover:text-emerald-300"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === "documents" ? (
        <div role="tabpanel" id="panel-documents" aria-labelledby="tab-documents">
          <DocumentManager />
        </div>
      ) : (
        <div role="tabpanel" id="panel-chat" aria-labelledby="tab-chat">
          <ChatInterface />
        </div>
      )}
    </div>
  );
}
