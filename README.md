# Nexo

Nexo turns your documents into a private searchable knowledge base Upload files then ask questions and get streamed answers grounded in your own content with citations back to the exact source

## What it does

- **One workspace** upload documents and chat with them from a single sidebar driven dashboard
- **Private multi tenant knowledge bases** Clerk organizations with role based membership checks
- **Grounded answers** every answer includes citations with quoted text and page numbers where available
- **Hybrid retrieval** dense vector search plus keyword search fused with Reciprocal Rank Fusion
- **Query understanding** query rewriting multi query retrieval optional Cohere reranking and MMR diversification
- **Resilient ingestion** extraction chunking embeddings and indexing with retries status tracking and recovery
- **Provider fallback** Gemini for answers with automatic Groq fallback Gemini embeddings with optional OpenAI fallback
- **Production ready** rate limits security headers health checks cost tracking and eval scripts

## Tech stack

| Layer | Technology |
| --- | --- |
| Framework | Next js 16 React 19 Tailwind CSS 4 |
| Auth | Clerk |
| Database | Prisma 7 Neon Postgres |
| Vector store | Qdrant |
| File storage | Vercel Blob |
| Background jobs | Inngest |
| Embeddings | Google Gemini |
| Generation | Google Gemini Groq fallback |
| Validation | Zod |

## Architecture

The diagram below shows the complete system client edge application server identity persistence background processing AI providers retrieval pipeline and the response path

```mermaid
flowchart TB
 U[User] --> BROWSER

 subgraph Client[Browser]
 BROWSER[Next.js UI]
 LAND[Landing page]
 WORKSPACE[Workspace shell sidebar]
 DOCS[Documents upload and status]
 CHATUI[Chat conversation and composer]
 BROWSER --> LAND
 BROWSER --> WORKSPACE
 WORKSPACE --> DOCS
 WORKSPACE --> CHATUI
 end

 subgraph Edge[Vercel Edge]
 PROXY[Clerk middleware and rate limits]
 end
 BROWSER --> PROXY

 subgraph App[Next.js Application]
 PAGES[App Router pages]
 API[REST route handlers]
 ACCESS[requireUserId and requireMembership]
 SSE[SSE streaming endpoint]
 PROXY --> PAGES
 PROXY --> API
 PROXY --> SSE
 API --> ACCESS
 SSE --> ACCESS
 end

 subgraph Identity[Identity]
 CLERK[(Clerk)]
 end
 ACCESS --> CLERK

 subgraph Persistence[Persistence]
 PG[(Neon Postgres)]
 BLOB[(Vercel Blob)]
 QD[(Qdrant Cloud)]
 end
 API --> PG
 API --> BLOB
 API --> QD
 SSE --> PG
 SSE --> QD

 subgraph Background[Background processing]
 OUTBOX[Ingestion outbox]
 EVENTS[(Inngest Cloud)]
 WORKER[Ingestion worker]
 STAGES[Extract then chunk then embed then index]
 RECOVERY[Recovery cron]
 DIRECT[Direct processing fallback]
 OUTBOX --> RECOVERY
 RECOVERY --> WORKER
 EVENTS --> WORKER
 DIRECT --> WORKER
 WORKER --> STAGES
 WORKER --> PG
 WORKER --> BLOB
 end
 API --> OUTBOX
 API --> EVENTS
 API --> DIRECT

 subgraph Providers[AI providers]
 GEMB[Gemini embeddings]
 GGEN[Gemini generation]
 GROQ[Groq generation fallback]
 COHERE[Cohere rerank optional]
 end
 STAGES --> GEMB
 GEMB --> QD
 STAGES --> QD
 GGEN --> GROQ

 subgraph Retrieval[Query pipeline]
 REWRITE[Query rewrite and multi-query]
 HYBRID[Hybrid dense plus keyword retrieval]
 RRF[Reciprocal Rank Fusion]
 RERANK[Rerank and MMR diversity]
 CTX[Context packing]
 GROUND[Citation grounding and validation]
 REWRITE --> HYBRID
 HYBRID --> RRF
 RRF --> RERANK
 RERANK --> CTX
 CTX --> GROUND
 end
 SSE --> REWRITE
 HYBRID --> QD
 HYBRID --> PG
 RERANK --> COHERE
 GROUND --> GGEN
 GROUND --> GROQ
 GROUND --> SSE
 SSE -->|SSE tokens and citations| BROWSER
```

### How to read it

- **Upload path ** browser authorizes with the API uploads directly to Blob and the callback records the file in Postgres The API writes an outbox row publishes an Inngest event and also registers a direct processing fallback so ingestion completes even if Inngest is unavailable
- **Ingestion path ** the worker claims an attempt reads the original file extracts and chunks text creates Gemini embeddings and upserts vectors into Qdrant with tenant payloads Status and processing events are written back to Postgres A recovery cron republishes stale outbox rows
- **Query path ** the stream endpoint rewrites the question runs dense and keyword retrieval in parallel fuses results with RRF optionally reranks and diversifies packs a token budget context asks Gemini with Groq fallback validates citations and streams tokens and sources to the browser
- **Tenant isolation ** every API call resolves a Clerk user and checks organization membership every database and Qdrant query filters by `organizationId` and `knowledgeBaseId`
- **Resilience ** outbox plus recovery direct fallback idempotent attempt claims exponential backoff vector re index on mismatch manual retry and provider fallback all prevent a single failure from stranding a document or a chat answer
## Project structure

```text
app/
 page.tsx Landing page
 layout.tsx Clerk provider and global header
 dashboard/ Unified workspace with sidebar
 WorkspaceShell.tsx Documents / Chat navigation
 DocumentManager.tsx Upload and manage files
 chat/ Chat interface and citations
 api/ REST endpoints
lib/
 db/ Prisma data access
 documents/ Validation and blob storage
 extraction/ PDF, DOCX, TXT and Markdown parsers
 chunking/ Text chunking
 embeddings/ Gemini embeddings
 qdrant/ Vector indexing and retrieval
 retrieval/ Hybrid search, RRF, filters
 query-rewriting/ Query expansion
 reranking/ Cohere reranking
 mmr/ Diversity selection
 generation/ Gemini and Groq providers
 grounding/ Citation grounding and abstention
 ingestion/ Ingestion pipeline and outbox
 inngest/ Background functions
prisma/schema.prisma Database schema
```

## Getting started

### 1 Install dependencies

```bash
npm install
```

### 2 Configure environment

```bash
copy .env.example .env
```

Fill in the required values in `.env` Minimum required

```env
DATABASE_URL=postgresql://...
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_...
CLERK_SECRET_KEY=sk_...
QDRANT_URL=https://...
QDRANT_API_KEY=...
BLOB_READ_WRITE_TOKEN=vercel_blob_rw_...
BLOB_STORE_ID=...
GEMINI_API_KEY=...
INNGEST_EVENT_KEY=...
INNGEST_SIGNING_KEY=...
```

Optional but useful

```env
GROQ_API_KEY=gsk_...
GROQ_MODEL=qwen/qwen3.8-27b
NEXO_GENERATION_PROVIDER=auto
MAX_UPLOAD_SIZE_BYTES=104857600
NEXO_MAX_PDF_PAGES=2000
NEXO_EMBEDDING_CONCURRENCY=1
```

The full list of tuning variables lives in `.env.example`

### 3 Prepare the database

```bash
npx prisma generate
npm run db:migrate
```

### 4 Start the app and the job worker

```bash
# Terminal 1
npm run dev

# Terminal 2
npx inngest-cli@latest dev
```

Open [http://localhost:3000](http://localhost:3000) The Inngest dev UI is at [http://localhost:8288](http://localhost:8288)

### 5 Check health

```bash
curl http://localhost:3000/api/health
```

All checks should report `ok`

## Using the app

1. Sign in A personal workspace and a default **My Documents** knowledge base are created automatically
2. Open **Dashboard Documents** and upload PDF DOCX TXT or Markdown files
3. Wait for the document to reach **Completed**
4. Switch to **Chat** select a document in the sidebar to scope questions to it and ask a question
5. Click a citation marker to inspect the source passage

## Deployment

Deploy to Vercel and add the environment variables from `.env.example` under **Project Settings Environment Variables**

Important deployment notes

- **Clerk** add your production domain to the Clerk dashboard
- **Vercel Blob** create a private Blob store and enable ** Add a read write token env var to this connection ** client uploads require `BLOB_READ_WRITE_TOKEN`
- **Inngest** set both `INNGEST_EVENT_KEY` and `INNGEST_SIGNING_KEY` from the same Inngest environment sync the app at `https://<your-domain>/api/inngest`
- **Gemini quota** large books consume many embedding tokens enable billing or raise the Gemini embedding quota
- **Groq fallback** `GROQ_API_KEY` enables answer generation fallback embeddings still require `GEMINI_API_KEY`
- `DIRECT_URL` is not required `DATABASE_URL` is used for both the app and Prisma client generation

## API endpoints

| Endpoint | Purpose |
| --- | --- |
| `GET /api/health` | Service health checks |
| `GET /api/organizations` | List or bootstrap organizations |
| `GET, POST /api/knowledge-bases` | Manage knowledge bases |
| `GET /api/documents` | List documents |
| `POST /api/documents/authorize` | Authorize a client upload |
| `POST /api/blob/upload` | Vercel Blob client upload callback |
| `POST /api/documents/ingest` | Queue document ingestion |
| `GET /api/documents/[id]/status` | Ingestion status and history |
| `POST /api/documents/[id]/retry` | Retry ingestion |
| `GET /api/conversations` | List conversations |
| `POST /api/conversations/[id]/messages/stream` | Stream a grounded answer |
| `POST /api/query` | One shot query |
| `ALL /api/inngest` | Inngest function endpoint |

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the development server |
| `npm run build` | Production build |
| `npm run lint` | Run ESLint |
| `npm test` | Run the full test suite |
| `npm run test:all` | Run integration and phase tests |
| `npm run db:generate` | Generate the Prisma client |
| `npm run db:migrate` | Apply database migrations |
| `npm run db:studio` | Open Prisma Studio |
| `npm run eval:rag` | Evaluate RAG quality |
| `npm run eval:retrieval` | Evaluate retrieval quality |
| `npm run eval:reranking` | Evaluate reranking quality |

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `storage: unavailable` in health | Add `BLOB_READ_WRITE_TOKEN` and restart the server |
| Documents stay `Queued` | Run the Inngest dev server locally or check Inngest Cloud keys and sync in production |
| `PDF has too many pages` | Raise `NEXO_MAX_PDF_PAGES` |
| `Embedding failed for N chunks` | Gemini embedding quota exceeded enable billing or retry with `NEXO_EMBEDDING_CONCURRENCY=1` |
| `Failed to retrieve the client token` | Missing Blob token or the Blob store connection was created without a read write token |
| `Document_dedupe_key` constraint | Duplicate upload fixed in `setContentHash` redeploy the latest code |
| Answer says insufficient information | The uploaded document does not contain the answer or indexing has not finished |

## Notes on diagrams

The diagrams above are written in **Mermaid** They render directly on GitHub and can be edited as plain text If you want a more decorative diagram later draw it in Excalidraw and export it as an SVG or PNG into `docs/` but Mermaid is the recommended default because it stays in sync with the code

