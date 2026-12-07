import type { Metadata } from 'next'
import { ClerkProvider, Show, SignInButton, SignUpButton, UserButton } from '@clerk/nextjs'
import { Geist, Geist_Mono } from 'next/font/google'
import Link from 'next/link'
import { Suspense } from 'react'
import './globals.css'

const geistSans = Geist({
  variable: '--font-geist-sans',
  subsets: ['latin'],
})

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
})

export const metadata: Metadata = {
  title: 'Nexo Chat with your documents',
  description:
    'Turn your documents into a private knowledge base and get answers you can trace back to the source',
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">
        <ClerkProvider>
          <header className="sticky top-0 z-20 flex h-16 items-center justify-center gap-4 border-b border-white/5 bg-[#04100b]/90 px-4 text-zinc-100 backdrop-blur-xl sm:gap-8 sm:px-8">
            <Link href="/" className="group flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500 text-[13px] font-bold text-black transition group-hover:bg-emerald-400">
                N
              </span>
              <span className="text-[15px] font-semibold tracking-tight">Nexo</span>
            </Link>
            <nav className="hidden items-center rounded-full border border-white/10 bg-white/[0.03] p-1 text-xs text-zinc-400 sm:flex">
              <Link href="/#features" className="rounded-full px-3 py-1.5 transition hover:bg-emerald-500/10 hover:text-emerald-300">
                Features
              </Link>
              <Link href="/#how-it-works" className="rounded-full px-3 py-1.5 transition hover:bg-emerald-500/10 hover:text-emerald-300">
                How it works
              </Link>
              <Link href="/dashboard" className="rounded-full px-3 py-1.5 transition hover:bg-emerald-500/10 hover:text-emerald-300">
                Documents
              </Link>
              <Link href="/dashboard?tab=chat" className="rounded-full px-3 py-1.5 transition hover:bg-emerald-500/10 hover:text-emerald-300">
                Chat
              </Link>
            </nav>
            <div className="flex items-center gap-1 sm:gap-2">
              <Suspense>
                <Show when="signed-out">
                  <SignInButton>
                    <button className="rounded-full px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition hover:text-emerald-300">
                      Sign in
                    </button>
                  </SignInButton>
                  <SignUpButton>
                    <button className="rounded-full bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-black transition hover:bg-emerald-400">
                      Get started
                    </button>
                  </SignUpButton>
                </Show>
                <Show when="signed-in">
                  <Link href="/dashboard" className="rounded-full border border-emerald-500/25 px-3.5 py-1.5 text-xs font-medium text-emerald-300 transition hover:bg-emerald-500/10">
                    Open app
                  </Link>
                  <UserButton />
                </Show>
              </Suspense>
            </div>
          </header>
          {children}
        </ClerkProvider>
      </body>
    </html>
  )
}
