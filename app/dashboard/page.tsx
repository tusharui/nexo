import { Show, SignInButton } from "@clerk/nextjs";
import type { Metadata } from "next";
import { Suspense } from "react";
import WorkspaceTabs from "./WorkspaceTabs";

export const metadata: Metadata = {
  title: "Workspace | Nexo",
  description: "Upload documents and chat with your knowledge base in one place",
};

export default function DashboardPage() {
  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-10 sm:px-8">
      <Suspense fallback={<p className="text-zinc-500">Loading…</p>}>
        <Show when="signed-in">
          <div className="mb-8">
            <h1 className="text-2xl font-semibold">Your workspace</h1>
            <p className="mt-1 text-sm text-zinc-500">
              Upload documents and ask questions about them in one place.
            </p>
          </div>
          <WorkspaceTabs />
        </Show>
        <Show when="signed-out">
          <div className="flex flex-col items-center gap-4 py-24 text-center">
            <h1 className="text-2xl font-semibold">Sign in to open your workspace</h1>
            <SignInButton>
              <button className="rounded-full bg-emerald-500 px-6 py-3 font-medium text-black">
                Sign in
              </button>
            </SignInButton>
          </div>
        </Show>
      </Suspense>
    </main>
  );
}
