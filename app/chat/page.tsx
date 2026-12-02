import { Show, SignInButton } from "@clerk/nextjs";
import type { Metadata } from "next";
import { Suspense } from "react";
import ChatInterface from "./ChatInterface";

export const metadata: Metadata = {
  title: "Chat | NEXO",
  description: "Ask questions about your uploaded documents",
};

export default function ChatPage() {
  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-10 sm:px-8">
      <Suspense fallback={<p className="text-zinc-500">Loading…</p>}>
        <Show when="signed-in">
          <div className="mb-8">
            <h1 className="text-2xl font-semibold">Chat</h1>
            <p className="mt-1 text-sm text-zinc-500">
              Ask questions about documents in a selected knowledge base.
            </p>
          </div>
          <ChatInterface />
        </Show>
        <Show when="signed-out">
          <div className="flex flex-col items-center gap-4 py-24 text-center">
            <h1 className="text-2xl font-semibold">Sign in to chat with your documents</h1>
            <SignInButton>
              <button className="rounded-full bg-purple-700 px-6 py-3 font-medium text-white">
                Sign in
              </button>
            </SignInButton>
          </div>
        </Show>
      </Suspense>
    </main>
  );
}
