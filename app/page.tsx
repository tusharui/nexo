import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Nexo Chat with your documents",
  description:
    "Turn your documents into a private searchable knowledge base Ask anything and get answers grounded in your own files with citations you can verify",
};

const icons = {
  arrow: <path d="M5 12h14m-6-6 6 6-6 6" />,
  upload: <path d="M12 16V4m0 0L7 9m5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />,
  chat: <path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 9 9 0 0 1-4-.9L3 21l1.9-4.6A8.4 8.4 0 0 1 4 11.5 8.5 8.5 0 0 1 12.5 3 8.5 8.5 0 0 1 21 11.5Z" />,
  search: <path d="m21 21-4.3-4.3M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z" />,
  layers: <path d="m12 2 9 5-9 5-9-5 9-5Zm9 10-9 5-9-5m18 5-9 5-9-5" />,
  shield: <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />,
  sparkles: <path d="M12 3v4m0 10v4M3 12h4m10 0h4M5.6 5.6l2.8 2.8m7.2 7.2 2.8 2.8m0-12.8-2.8 2.8M8.4 15.6l-2.8 2.8" />,
  check: <path d="m5 12 4 4L19 6" />,
  bolt: <path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z" />,
  quote: <path d="M9 7H5a2 2 0 0 0-2 2v3a2 2 0 0 0 2 2h2v1a2 2 0 0 1-2 2m14-10h-4a2 2 0 0 0-2 2v3a2 2 0 0 0 2 2h2v1a2 2 0 0 1-2 2" />,
  file: <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6Zm0 0v6h6M8 13h8m-8 4h5" />,
  lock: <path d="M5 11h14v10H5V11Zm3 0V7a4 4 0 0 1 8 0v4" />,
  refresh: <path d="M21 12a9 9 0 0 1-15.5 6.2M3 12a9 9 0 0 1 15.5-6.2M3 4v6h6m12 10v-6h-6" />,
  gauge: <path d="M12 14 16 9m-4 11a10 10 0 1 1 0-20 10 10 0 0 1 0 20Z" />,
  book: <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V4H6.5A2.5 2.5 0 0 0 4 6.5v13Zm0 0A2.5 2.5 0 0 0 6.5 22H20v-5" />,
  users: <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m7-10a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm13 10v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8" />,
  clipboard: <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2m4 0a2 2 0 0 1 2 2v0a2 2 0 0 1-2 2h0a2 2 0 0 1-2-2v0a2 2 0 0 1 2-2Zm-3 9h6m-6 4h4" />,
};

type IconName = keyof typeof icons;

function Icon({ name, className = "h-5 w-5" }: { name: IconName; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {icons[name]}
    </svg>
  );
}

function Brand() {
  return (
    <span className="flex items-center gap-2">
      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500 text-sm font-bold text-black shadow-sm shadow-emerald-500/30">
        N
      </span>
      <span className="text-lg font-semibold tracking-tight text-white">Nexo</span>
    </span>
  );
}

const features: Array<{ icon: IconName; title: string; description: string }> = [
  {
    icon: "quote",
    title: "Answers you can verify",
    description:
      "Every response links back to the exact document and chunk it came from with quoted text and page numbers where available",
  },
  {
    icon: "layers",
    title: "Hybrid retrieval",
    description:
      "Dense vector search and keyword search run together then results are fused so precise terms and fuzzy meaning both count",
  },
  {
    icon: "sparkles",
    title: "Smarter questions",
    description:
      "Nexo rewrites and expands your query retrieves from several angles then reranks and diversifies the best passages",
  },
  {
    icon: "chat",
    title: "Real conversations",
    description:
      "Follow up questions keep the thread in mind Answers stream as they are generated so you are not left waiting",
  },
  {
    icon: "refresh",
    title: "Ingestion that recovers",
    description:
      "Uploads move through extraction chunking embeddings and indexing with retries status tracking and safe reprocessing",
  },
  {
    icon: "shield",
    title: "Private and multi-tenant",
    description:
      "Clerk sign in organization memberships private file storage and rate limits keep each teams knowledge to itself",
  },
];

const steps: Array<{ number: string; title: string; body: string }> = [
  {
    number: "01",
    title: "Create a knowledge base",
    body: "Sign in open Documents pick your organization and create a knowledge base Think of it as a folder for one topic team or project",
  },
  {
    number: "02",
    title: "Add your documents",
    body: "Drag and drop PDF DOCX TXT or MD files Nexo extracts the text splits it into chunks creates embeddings and indexes them in the background",
  },
  {
    number: "03",
    title: "Wait for the green check",
    body: "The document list shows live status When a file reaches Completed its chunks are searchable Failed files can be retried with one click",
  },
  {
    number: "04",
    title: "Ask and verify",
    body: "Open Chat select the same organization and knowledge base then ask a question Click a citation such as 1 to inspect the source passage",
  },
];

const useCases: Array<{ icon: IconName; title: string; body: string }> = [
  {
    icon: "users",
    title: "Team knowledge",
    body: "Give new teammates a way to ask about handbooks policies and runbooks instead of digging through drives",
  },
  {
    icon: "book",
    title: "Study and research",
    body: "Load papers notes and books then ask for summaries or compare what different sources say on a topic",
  },
  {
    icon: "clipboard",
    title: "Customer support",
    body: "Keep product docs and FAQs in one place so answers are consistent and always backed by a source",
  },
  {
    icon: "file",
    title: "Personal archive",
    body: "Turn contracts invoices and old notes into something you can actually search and ask questions about",
  },
];

export default function Home() {
  return (
    <div className="flex-1 bg-[#050806] text-zinc-100 selection:bg-emerald-500/30">
      <section className="relative overflow-hidden border-b border-emerald-500/10 bg-[#050806] px-4 pb-16 pt-12 sm:px-8 sm:pb-20 sm:pt-24">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-[520px] bg-[radial-gradient(60%_60%_at_50%_0%,rgba(16,185,129,0.28),transparent_70%)]" />
        <div className="pointer-events-none absolute -left-40 top-1/3 h-96 w-96 rounded-full bg-emerald-600/10 blur-[120px]" />
        <div className="pointer-events-none absolute -right-40 top-1/2 h-96 w-96 rounded-full bg-teal-500/10 blur-[120px]" />
        <div className="relative mx-auto max-w-6xl text-center">
          <span className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/5 px-4 py-1.5 text-xs font-medium text-emerald-300">
            <Icon name="sparkles" className="h-3.5 w-3.5" />
            Your documents finally useful
          </span>
          <h1 className="mx-auto mt-7 max-w-4xl text-[2.25rem] font-semibold leading-[1.05] tracking-[-0.04em] sm:text-5xl md:text-6xl">
            <span className="block">Stop searching</span>
            <span className="block bg-linear-to-r from-emerald-300 to-emerald-500 bg-clip-text text-transparent">
              Start knowing
            </span>
          </h1>
          <p className="mx-auto mt-6 max-w-2xl text-sm leading-7 text-zinc-400 text-pretty sm:text-base sm:leading-8 lg:text-lg">
            Turn your documents into a private searchable knowledge base Ask anything and
            get answers grounded in your own files with citations you can verify
          </p>
          <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Link
              href="/dashboard"
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-emerald-500 px-6 text-xs font-semibold sm:h-12 sm:text-sm text-black shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-400 sm:w-auto"
            >
              Build your knowledge base
              <Icon name="arrow" className="h-4 w-4" />
            </Link>
            <Link
              href="/dashboard?tab=chat"
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/5 px-6 text-xs font-semibold sm:h-12 sm:text-sm text-emerald-300 transition hover:bg-emerald-500/15 sm:w-auto"
            >
              Explore the chat
            </Link>
          </div>
          <p className="mt-6 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-zinc-500">
            <span>PDF</span>
            <span>DOCX</span>
            <span>TXT</span>
            <span>MD</span>
            <span>up to 100 MB per file</span>
            <span>private by default</span>
          </p>
          <div className="relative mx-auto mt-16 max-w-5xl text-left">
            <div className="absolute -inset-4 -z-10 rounded-[2rem] bg-linear-to-r from-emerald-500/20 via-emerald-400/5 to-teal-500/20 blur-3xl" />
            <div className="overflow-hidden rounded-2xl border border-emerald-500/20 bg-[#0a0f0c] shadow-2xl shadow-black/60">
              <div className="flex items-center gap-2 border-b border-white/10 bg-white/[0.03] px-4 py-3">
                <span className="h-2.5 w-2.5 rounded-full bg-red-400/80" />
                <span className="h-2.5 w-2.5 rounded-full bg-amber-400/80" />
                <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
                <span className="ml-3 hidden rounded-md bg-black/40 px-2 py-1 font-mono text-[10px] text-zinc-500 sm:inline">
                  nexo chat
                </span>
              </div>
              <div className="grid min-h-[320px] md:min-h-[360px] md:grid-cols-[210px_1fr]">
                <aside className="hidden flex-col gap-4 border-r border-white/10 p-4 md:flex">
                  <Brand />
                  <div className="rounded-lg bg-emerald-500 px-3 py-2 text-center text-xs font-semibold text-black">
                    New conversation
                  </div>
                  <div>
                    <p className="px-2 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                      Conversations
                    </p>
                    <ul className="mt-2 space-y-1 text-xs">
                      <li className="rounded-lg bg-emerald-500/10 px-2 py-2 font-medium text-emerald-300">
                        Remote work policy
                      </li>
                      <li className="px-2 py-2 text-zinc-500">Q3 product roadmap</li>
                      <li className="px-2 py-2 text-zinc-500">Onboarding guide</li>
                    </ul>
                  </div>
                  <div className="mt-auto">
                    <p className="px-2 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                      Knowledge base
                    </p>
                    <div className="mt-2 flex items-center gap-2 rounded-lg border border-white/10 px-2 py-2 text-xs">
                      <Icon name="book" className="h-3.5 w-3.5 text-emerald-400" />
                      <span className="truncate">Team handbook</span>
                    </div>
                  </div>
                </aside>
                <div className="flex flex-col p-3 sm:p-6">
                  <div className="flex items-center justify-between border-b border-white/10 pb-3">
                    <p className="text-sm font-semibold">Remote work policy</p>
                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                      4 sources
                    </span>
                  </div>
                  <div className="flex-1 space-y-4 py-5">
                    <div className="ml-auto max-w-[85%] rounded-2xl bg-emerald-600 px-4 py-2.5 text-xs leading-5 text-black sm:text-sm">
                      Can I work remotely from another country
                    </div>
                    <div className="max-w-[92%] rounded-2xl bg-white/[0.05] px-4 py-3 text-xs leading-6 text-zinc-200 sm:text-sm">
                      Yes Team members may work remotely from any country where the company
                      has an entity provided the arrangement is approved in advance by your
                      manager <span className="font-mono text-emerald-300">1</span> Requests
                      should be submitted at least 30 days before the planned move{" "}
                      <span className="font-mono text-emerald-300">2</span>
                      <div className="mt-4 border-t border-white/10 pt-3">
                        <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                          Sources
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-[10px] text-emerald-300">
                            <Icon name="file" className="h-3 w-3" /> handbook pdf 12
                          </span>
                          <span className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-2 py-1 text-[10px] text-zinc-400">
                            <Icon name="file" className="h-3 w-3" /> travel policy docx 4
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-black/20 px-3 py-2.5 text-xs text-zinc-500">
                    Ask a follow up question
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="border-b border-emerald-500/10 bg-[#070a08] px-4 py-10 sm:px-8">
        <div className="mx-auto grid max-w-6xl gap-6 text-center sm:grid-cols-3">
          {[
            { icon: "quote" as const, title: "Grounded in your files", body: "No invented facts every answer points to a source" },
            { icon: "bolt" as const, title: "Streams as it thinks", body: "See tokens arrive in real time and stop anytime" },
            { icon: "lock" as const, title: "Stays within your team", body: "Private uploads org membership checks and rate limits" },
          ].map((item) => (
            <div key={item.title} className="flex flex-col items-center gap-2">
              <Icon name={item.icon} className="h-5 w-5 text-emerald-400" />
              <p className="text-sm font-semibold text-white">{item.title}</p>
              <p className="max-w-xs text-xs leading-5 text-zinc-500">{item.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="features" className="relative scroll-mt-20 overflow-hidden px-4 py-14 sm:px-8 sm:py-24">
        <div className="pointer-events-none absolute -right-52 top-10 h-96 w-96 rounded-full bg-emerald-600/10 blur-[130px]" />
        <div className="relative mx-auto max-w-6xl">
          <div className="max-w-2xl">
            <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-emerald-400">
              What you get
            </p>
            <h2 className="mt-4 text-[2rem] font-semibold leading-[1.1] tracking-[-0.035em] text-white text-pretty sm:text-[2.75rem]">
              A search engine that explains itself
            </h2>
            <p className="mt-5 max-w-xl text-[15px] leading-[1.8] text-zinc-400 text-pretty">
              Nexo handles the unglamorous work cleaning text splitting it into chunks
              indexing it and finding the right passages so you can focus on asking good
              questions
            </p>
          </div>
          <div className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {features.map((feature, index) => (
              <div
                key={feature.title}
                className="relative rounded-2xl border border-emerald-500/15 bg-emerald-500/[0.03] p-5 transition hover:-translate-y-0.5 hover:border-emerald-500/40 hover:bg-emerald-500/[0.06] sm:p-6"
              >
                <span className="absolute right-5 top-5 font-mono text-[10px] tracking-[0.15em] text-emerald-500/50">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-400">
                  <Icon name={feature.icon} className="h-[18px] w-[18px]" />
                </div>
                <h3 className="mt-5 text-[15px] font-semibold tracking-[-0.01em] text-white">
                  {feature.title}
                </h3>
                <p className="mt-2.5 text-[13px] leading-[1.75] text-zinc-400 text-pretty">
                  {feature.description}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section
        id="how-it-works"
        className="scroll-mt-20 border-y border-emerald-500/10 bg-[#080a09] px-4 py-14 sm:px-8 sm:py-24"
      >
        <div className="mx-auto max-w-6xl">
          <div className="max-w-2xl">
            <p className="font-mono text-[11px] font-medium uppercase tracking-[0.22em] text-emerald-400">
              How to use it
            </p>
            <h2 className="mt-4 text-[2rem] font-semibold leading-[1.1] tracking-[-0.035em] text-white text-pretty sm:text-[2.75rem]">
              From a pile of files to a clear answer
            </h2>
            <p className="mt-5 max-w-xl text-[15px] leading-[1.8] text-zinc-400 text-pretty">
              Four steps no configuration files and no prompt engineering required
            </p>
          </div>
          <div className="mt-14 grid gap-5 md:grid-cols-2 lg:grid-cols-4">
            {steps.map((step) => (
              <div
                key={step.number}
                className="relative rounded-2xl border border-emerald-500/15 bg-[#0a0f0c] p-5 sm:p-6"
              >
                <span className="font-mono text-[11px] font-medium tracking-[0.2em] text-emerald-400">
                  {step.number}
                </span>
                <h3 className="mt-5 text-[15px] font-semibold tracking-[-0.01em] text-white">
                  {step.title}
                </h3>
                <p className="mt-2.5 text-[13px] leading-[1.75] text-zinc-400 text-pretty">
                  {step.body}
                </p>
              </div>
            ))}
          </div>
          <div className="mt-10 flex flex-col items-start gap-4 rounded-2xl border border-emerald-500/25 bg-emerald-500/5 p-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <Icon name="clipboard" className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
              <p className="text-[13px] leading-[1.75] text-zinc-300">
                <span className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-emerald-400">
                  Supported formats
                </span>{" "}
                PDF DOCX TXT and Markdown Each file can be up to 100 MB Processing happens in
                the background so you can upload several files at once
              </p>
            </div>
            <Link
              href="/dashboard"
              className="inline-flex shrink-0 items-center gap-2 font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-emerald-300 transition hover:text-emerald-200"
            >
              Go to Documents <Icon name="arrow" className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </section>

      <section id="use-cases" className="relative scroll-mt-20 overflow-hidden px-4 py-14 sm:px-8 sm:py-24">
        <div className="pointer-events-none absolute -left-52 top-20 h-96 w-96 rounded-full bg-emerald-600/10 blur-[130px]" />
        <div className="relative mx-auto max-w-6xl">
          <div className="max-w-2xl">
            <p className="font-mono text-[11px] font-medium uppercase tracking-[0.22em] text-emerald-400">
              Who it is for
            </p>
            <h2 className="mt-4 text-[2rem] font-semibold leading-[1.1] tracking-[-0.035em] text-white text-pretty sm:text-[2.75rem]">
              One knowledge base many uses
            </h2>
          </div>
          <div className="mt-12 grid gap-5 sm:grid-cols-2">
            {useCases.map((useCase) => (
              <div
                key={useCase.title}
                className="flex gap-4 rounded-2xl border border-emerald-500/15 bg-white/[0.02] p-5 sm:p-6"
              >
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-400">
                  <Icon name={useCase.icon} />
                </div>
                <div>
                  <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-white">
                    {useCase.title}
                  </h3>
                  <p className="mt-2 text-[13px] leading-[1.75] text-zinc-400 text-pretty">
                    {useCase.body}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="px-4 py-14 sm:px-8 sm:py-24">
        <div className="relative mx-auto max-w-6xl overflow-hidden rounded-3xl bg-linear-to-br from-emerald-400 via-emerald-500 to-teal-600 px-6 py-14 text-center text-black sm:px-12">
          <div className="absolute -right-16 -top-16 h-56 w-56 rounded-full bg-white/20 blur-2xl" />
          <div className="absolute -bottom-24 -left-10 h-64 w-64 rounded-full bg-emerald-900/20 blur-3xl" />
          <div className="relative">
            <Icon name="sparkles" className="mx-auto h-7 w-7 text-emerald-950" />
            <h2 className="mx-auto mt-5 max-w-2xl text-3xl font-semibold tracking-[-0.03em] sm:text-4xl">
              Your documents already hold the answers
            </h2>
            <p className="mx-auto mt-4 max-w-xl text-sm leading-6 text-emerald-950/80 text-pretty sm:text-base">
              Give Nexo a few files and see how much faster it is to find what you already
              know
            </p>
            <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <Link
                href="/dashboard"
                className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-full bg-black px-6 text-xs font-semibold text-emerald-300 sm:h-11 sm:text-sm transition hover:bg-emerald-950 sm:w-auto"
              >
                Start with your documents
                <Icon name="arrow" className="h-4 w-4" />
              </Link>
              <Link
                href="/dashboard?tab=chat"
                className="inline-flex h-10 w-full items-center justify-center rounded-full border border-black/30 px-6 text-xs font-semibold text-black sm:h-11 sm:text-sm transition hover:bg-black/10 sm:w-auto"
              >
                Open the chat
              </Link>
            </div>
          </div>
        </div>
      </section>

      <footer className="border-t border-emerald-500/10 bg-[#030504] px-5 py-10 sm:px-8">
        <div className="mx-auto flex max-w-6xl flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <Brand />
            <p className="mt-2 max-w-sm text-xs leading-5 text-zinc-500">
              Chat with your documents and get answers you can trace back to the source
            </p>
          </div>
          <nav className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-zinc-400">
            <Link href="/#features" className="hover:text-emerald-300">Features</Link>
            <Link href="/#how-it-works" className="hover:text-emerald-300">How it works</Link>
            <Link href="/dashboard" className="hover:text-emerald-300">Documents</Link>
            <Link href="/dashboard?tab=chat" className="hover:text-emerald-300">Chat</Link>
            <Link href="/api/health" className="hover:text-emerald-300">Status</Link>
          </nav>
        </div>
        <p className="mx-auto mt-8 max-w-6xl font-mono text-xs text-zinc-600">
          Nexo All rights reserved
        </p>
      </footer>
    </div>
  );
}
