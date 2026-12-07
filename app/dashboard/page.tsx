import { Show, SignInButton } from "@clerk/nextjs";
import type { Metadata } from "next";
import { Suspense } from "react";
import WorkspaceShell from "./WorkspaceShell";

export const metadata: Metadata = {
  title: "Workspace | Nexo",
  description: "Upload documents and chat with your knowledge base in one place",
};

export default function DashboardPage() {
  return (
    <Suspense fallback={<p className="p-8 text-zinc-500">Loading…</p>}>
      <Show when="signed-in">
        <WorkspaceShell />
      </Show>
      <Show when="signed-out">
        <div className="flex flex-1 flex-col items-center gap-4 px-4 py-24 text-center">
          <h1 className="text-2xl font-semibold">Sign in to open your workspace</h1>
          <SignInButton>
            <button className="rounded-full bg-emerald-500 px-6 py-3 font-medium text-black">
              Sign in
            </button>
          </SignInButton>
        </div>
      </Show>
    </Suspense>
  );
}
