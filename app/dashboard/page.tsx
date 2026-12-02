import { Show, SignInButton } from "@clerk/nextjs";
import type { Metadata } from "next";
import { Suspense } from "react";
import DocumentManager from "./DocumentManager";

export const metadata: Metadata = {
  title: "Documents | Recallix",
  description: "Upload and manage knowledge base documents",
};

export default function DashboardPage() {
  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-10 sm:px-8">
      <Suspense fallback={<p className="text-zinc-500">Loading…</p>}>
        <Show when="signed-in">
          <div className="mb-8">
            <h1 className="text-2xl font-semibold">Documents</h1>
            <p className="mt-1 text-sm text-zinc-500">
              Upload files to your knowledge base and manage them here.
            </p>
          </div>
          <DocumentManager />
        </Show>
        <Show when="signed-out">
          <div className="flex flex-col items-center gap-4 py-24 text-center">
            <h1 className="text-2xl font-semibold">Sign in to manage documents</h1>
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
