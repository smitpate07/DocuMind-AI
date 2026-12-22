# DocuMind AI Backend

![API: FastAPI, Python 3.12+](https://img.shields.io/badge/API-FastAPI%20%7C%20Python%203.12%2B-2ea44f)
![database: PostgreSQL 16, pgvector](https://img.shields.io/badge/database-PostgreSQL%2016%20%7C%20pgvector-0969da)
![queue: Redis, Celery](https://img.shields.io/badge/queue-Redis%20%7C%20Celery-d73a49)
![AI: Gemini, OpenAI](https://img.shields.io/badge/AI-Gemini%20%7C%20OpenAI-8250df)
![workflows: LangGraph, LangChain](https://img.shields.io/badge/workflows-LangGraph%20%7C%20LangChain-1c3c3c)
![auth: Supabase JWT](https://img.shields.io/badge/auth-Supabase%20JWT-2ea44f)
![cloud: AWS ECS Fargate](https://img.shields.io/badge/cloud-AWS%20ECS%20Fargate-232f3e)
![infrastructure: Terraform, Docker](https://img.shields.io/badge/infrastructure-Terraform%20%7C%20Docker-8250df)

The API and background workers behind DocuMind AI. They read and index PDF, DOCX and TXT files, answer questions with page citations, and write summaries and comparisons that a person approves before export to PDF or Word.

For what the product does, see the [main README](../README.md).

**Contents:** [Quick start](#quick-start) · [How it works](#how-it-works) · [AI workflows (LangGraph)](#ai-workflows-langgraph) · [Folders](#folders) · [API](#api) · [AI keys](#ai-keys) · [Settings](#settings) · [Tests](#tests) · [Deploy to AWS](#deploy-to-aws) · [Where data lives](#where-data-lives) · [Processing trace](#processing-trace) · [Known limits](#known-limits) · [Troubleshooting](#troubleshooting)

## Quick start

You need Docker, Python 3.12+, Node.js and `make` (Windows: `winget install ezwinports.make`, and use Git Bash). Run every `make` command from the repo root; `make help` lists them all. If your Python command is `python3`, add `PYTHON=python3` to `make setup`.

**1. Install everything** (Postgres and Redis in Docker, Python packages, `backend/.env`, database tables, website packages):

```bash
make setup
```

**2. Edit `backend/.env`:**

| Setting | Value |
|---|---|
| `SUPABASE_URL` | The same URL as the website's `VITE_SUPABASE_URL` |
| `JOB_KEY_SECRET` | 32+ random characters. **The API won't start without it.** Generate one with `python -c "import secrets; print(secrets.token_urlsafe(48))"` |

**3. Point the website at your local API.** The committed root `.env` points it at the deployed API. Create `.env.local` in the repo root (gitignored, takes priority) with:

```bash
VITE_DOCUMIND_API_URL=http://localhost:8000
```

**4. Start each part in its own terminal:**

```bash
make dev-api        # http://localhost:8000/docs
make dev-worker
make dev-frontend   # http://localhost:8080
```

`make check` confirms the API can reach the database, Redis and storage. Add your Gemini or OpenAI key in the website under **Profile → AI provider & key**.

**To run without an AI key,** set these in `backend/.env`. All three are needed, because the fake models are ignored in the default `user` mode (`make use-fake` sets only the last two):

```bash
AI_KEYS_MODE=platform
LLM_PROVIDER=fake
EMBEDDING_PROVIDER=fake
```

<details>
<summary>Without <code>make</code></summary>

```bash
cd backend
docker compose up -d
python -m venv .venv
.venv/Scripts/pip install -e ".[dev]"     # macOS/Linux: .venv/bin/...
cp .env.example .env                      # then edit it as in step 2
.venv/Scripts/alembic upgrade head
.venv/Scripts/uvicorn app.main:app --port 8000
# second terminal; --pool=solo is needed on Windows only
.venv/Scripts/celery -A app.worker.celery_app worker -Q ingest,llm --pool=solo --loglevel INFO
```

</details>

## How it works

```
Website ── Supabase sign-in ──► access token
   │  Authorization: Bearer <token>
   ▼
FastAPI (stateless) ──► Postgres + pgvector      documents, chunks, vectors, keyword index, chats, jobs, reviews
   ├─► S3-compatible storage                     original files
   ├─► LangGraph "Ask AI" graph ──► LangChain chat model (Gemini or OpenAI)   cited answers, streamed
   └─► Redis ──► Celery worker, queue "ingest"   parse → chunk → embed → index
             └─► Celery worker, queue "llm"      LangGraph "review" graph: summaries, comparisons
```

- **Search:** pgvector cosine search (HNSW index) and Postgres full-text search each return candidates. Reciprocal Rank Fusion merges them, and an optional local cross-encoder reranks the result (`RERANKER=fastembed`).
- **Citations:** the model must cite sources as `[S1]`, `[S2]`. The API drops any citation that wasn't in the sources it sent. An answer with no valid citation returns `grounded: false`.
- **Privacy:** documents, chunks, chats, jobs, reviews and collections carry an `owner_id` (the Supabase user ID), and queries filter on it. Messages and collection memberships are reached through their parent chat or collection.
- **Two queues:** slow AI jobs never hold up indexing, and each queue scales on its own.
- **Portable:** the app needs only a Postgres URL (with pgvector 0.8+), a Redis URL, an S3-compatible bucket and a JWT issuer. Only the deployment code in `deploy/` is specific to AWS.

## AI workflows (LangGraph)

All three AI features run as [LangGraph](https://docs.langchain.com/oss/python/langgraph/overview) graphs (`app/graphs/`), using LangChain chat models (`ChatGoogleGenerativeAI`, `ChatOpenAI`) built per request from the user's own key (or the server's, in platform mode). Celery still runs the long jobs; the graph is what a job runs.

**Ask AI** (`chat_graph.py`): a self-correcting search, sometimes called corrective RAG.

```
START → rewrite → retrieve → grade ──(useful sources)──► generate → verify → END
                     ▲          │
                     └─ refine ◄┴─(none, first try)
                                └─(none, after retry)──► no_evidence → END
```

| Step | What it does |
|---|---|
| rewrite | Turns a follow-up ("and the penalty?") into a standalone question. Fast model; only when there is history. |
| retrieve | Hybrid search (vectors + full text) over the documents in scope. |
| grade | The fast model keeps only the sources that help answer the question. If grading fails, all sources are kept. |
| refine | Nothing useful found: rewrites the search once and tries again. |
| generate | The main model answers from the graded sources with `[S#]` citations, streamed token by token. |
| verify | Drops citations that don't point to a provided source. No valid citation → `grounded: false`. |
| no_evidence | Says plainly the documents don't cover it, without calling the main model. |

The stream (`POST /chat/stream`) reports each step as a `step` event, so the website shows "Searching your documents…" and "Checking which sources answer this…" before the answer starts.

**Analyze and Compare** (`review_graph.py`): one graph for 1 document (analysis) or 2–5 (comparison).

```
START ──(Send, one per page group, in parallel)──► condense → assemble → draft ──(readable JSON)──► END
                                                                            ▲  └─(unreadable, once)─┘
```

| Step | What it does |
|---|---|
| condense | Map step. Documents that fit pass through unchanged; long ones are split into page groups, condensed in parallel (`ANALYSIS_MAX_CONCURRENCY`, default 4). |
| assemble | Joins each document's notes in page order, within its share of the context. |
| draft | The main model in JSON mode writes the analysis or comparison, using the optional focus and any revision notes. |
| check | Unreadable JSON gets one retry, then the job fails with a clear message. |

The job's progress bar moves as steps finish (30% → 60% → 90%).

**No state is saved.** The graphs are compiled without a checkpointer, and the models and key travel in LangGraph's runtime context, never in the graph state. So a run leaves nothing behind, in line with the never-store-keys rule.

**Cost per question:** usually 2 model calls (grade, answer), or 3 for a follow-up (rewrite first). If the first search finds nothing useful, a refined search brings the maximum to 5. Rewriting, grading and refining use the fast model: `gemini-2.5-flash-lite` for Gemini. For OpenAI it is `gpt-4.1-mini`, the same as the main model. Each new search query also needs one embedding call.

## Folders

| Path | What's inside |
|---|---|
| `app/main.py` | App start-up, error responses, health checks |
| `app/api/` | HTTP endpoints, one file per area |
| `app/core/` | Settings, token checks, rate limits, logging, Redis |
| `app/db/` | Database models and sessions |
| `app/graphs/` | LangGraph workflows: Ask AI, and Analyze/Compare |
| `app/llm/` | LangChain chat models and embeddings (Gemini, OpenAI, fake), prompts, AI key handling |
| `app/rag/` | File parsing, chunking, hybrid search |
| `app/services/` | Business logic: ingestion, chat, analysis, collections, reports, usage |
| `app/worker/` | Celery tasks, queue metrics, processing trace |
| `app/storage.py` | File storage: S3-compatible or local disk |
| `alembic/` | Database migrations |
| `deploy/` | [AWS deployment guide](deploy/README.md), Terraform modules, and ECS deploy and rollback scripts |
| `scripts/` | Rebuilds the precomputed results for the public demo |
| `tests/` | Test suite |

## API

Interactive docs are at `/docs` (turned off when `ENV=prod`; the schema at `/openapi.json` stays available). Every endpoint below is under `/api` and needs `Authorization: Bearer <Supabase access token>`.

| Area | Endpoint | Notes |
|---|---|---|
| **Documents** | `POST /documents` | Multipart `files`. Uploading 2+ files together also creates a collection |
| | `GET /documents` | `?purpose=library\|analysis\|all` |
| | `GET`, `DELETE /documents/{id}` | |
| | `GET /documents/{id}/pages/{page}` | Text of one page, to show a citation in context |
| | `POST /documents/{id}/reprocess` | |
| | `POST /documents/reindex` | Re-indexes documents made with a different embedding model |
| **Collections** | `GET`, `POST /collections` | |
| | `PUT`, `DELETE /collections/{id}` | Rename, or ungroup. `?delete_documents=true` deletes the files too |
| | `POST /collections/{id}/documents` | |
| | `DELETE /collections/{id}/documents/{document_id}` | Keeps the document itself |
| **Chat** | `POST /chat` | `question`, plus optional `conversation_id`, `collection_id`, `document_ids`, `top_k` |
| | `POST /chat/stream` | Same input. Server-sent events: `step`, `meta`, `token`, `done`, `error` ([example](#example-ask-a-question)) |
| **Conversations** | `GET /conversations` | `?q=` searches titles and messages |
| | `GET`, `PUT`, `DELETE /conversations/{id}` | `PUT` renames |
| **Analysis** | `POST /analyze` | `document_id`, optional `focus`, `revision_of` |
| | `POST /compare` | `document_ids` (2–5), optional `focus`, `revision_of` |
| **Jobs** | `GET /jobs`, `GET /jobs/{id}` | Progress of background work |
| **Reviews** | `GET /reviews` | `?status=pending\|approved\|rejected\|changes_requested` |
| | `GET`, `PUT`, `DELETE /reviews/{id}` | `PUT` sets `status`, `reviewer_notes` or `content` |
| **Reports** | `GET /reports` | Approved reviews |
| | `GET /reports/{id}/download` | `?format=pdf\|docx`, approved reviews only |
| **Instructions** | `GET /instructions` | |
| | `PUT /instructions/{workflow}` | `chat`, `analysis` or `compare`. Your preferences, added to the built-in rules |
| **Usage** | `GET /usage` | `?days=7` to `90` (default 30) |
| **AI keys** | `POST /ai-keys/check` | Tests a key with one small call |
| | `GET /ai-keys/status` | Current embedding model, and how many documents need re-indexing |

Uploads, reprocessing, re-indexing, analysis and comparison return **202** and finish in the background.

**Analysis-only uploads** (`POST /documents?purpose=analysis`) are for summaries and comparisons. They are read but not indexed, are left out of the normal document list, and expire after 7 days.

**Health checks** sit outside `/api` and need no token: `/healthz` (process is up), `/readyz` (database, Redis and storage) and `/metrics` (Prometheus). On AWS all three are reachable from the internet through CloudFront. Restrict `/metrics` before production if you don't want traffic figures to be public.

### Example: ask a question

```bash
curl -N http://localhost:8000/api/chat/stream \
  -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
  -H "X-AI-Provider: gemini" \
  -H "X-AI-Key: $GEMINI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"question": "What is the notice period?"}'
```

| Event | Contains |
|---|---|
| `step` | Progress: `rewriting`, `searching`, `grading` or `refining` |
| `meta` | `conversation_id` (send it back to continue the chat) and the `sources` the answer may cite |
| `token` | The next piece of answer text |
| `done` | The final `answer`, with checked `citations`, `grounded` and `message_id` |
| `error` | `message`. The `code` is `ai_key` when the problem is the AI key |

### Errors

Error responses carry a `detail` message. AI key problems also have a `code`; see [AI keys](#ai-keys).

| Status | Meaning |
|---|---|
| **401** | Missing, invalid or expired sign-in token |
| **404** | Not found, or it belongs to another user |
| **409** | Not possible in the current state, such as analyzing a document that is still processing or editing an approved report |
| **429** | Rate limit reached. `Retry-After` gives the seconds to wait |
| **503** | The AI provider is unavailable |

Once a stream has started its status is already 200, so later failures arrive as an `error` event.

> When you add, rename or remove an endpoint, update [src/routes/docs.tsx](../src/routes/docs.tsx) too. A test fails if the website's API page doesn't match.

## AI keys

By default (`AI_KEYS_MODE=user`) each user brings their own key, and the server never stores it.

| Provider | Answers and summaries | Embeddings (768 dimensions) |
|---|---|---|
| **Gemini** | `gemini-2.5-flash` | `gemini-embedding-001` |
| **OpenAI** | `gpt-4.1-mini` | `text-embedding-3-small` |

- **In the browser:** kept in `localStorage` if "Remember on this device" is ticked, otherwise in `sessionStorage`. Removed on sign-out.
- **In requests:** sent in the `X-AI-Provider` and `X-AI-Key` headers, and used in memory for that request only.
- **In background jobs:** encrypted with `JOB_KEY_SECRET`, valid for 24 hours, and decrypted only in the worker's memory. Redis runs memory-only, so job messages never reach disk.
- **In logs:** shown as `****`. A test searches the database and captured logs to confirm no key is saved.

| Response | `code` | Meaning |
|---|---|---|
| **428** | `ai_key_required` | No usable key was sent |
| **400** | `ai_key_rejected` | The provider refused the key. In `/chat/stream` this is an `error` event with code `ai_key` |

**Switching provider:** vectors from different models can't be compared, so search only uses documents indexed with the current key's model. Re-index the rest with `POST /api/documents/reindex`; the website offers this after a switch.

**Platform mode** (`AI_KEYS_MODE=platform`) uses the server's own `LLM_*` and `EMBEDDING_*` settings for everyone. It also supports any OpenAI-compatible API, such as vLLM or Ollama.

## Settings

Every setting is an environment variable. These are the ones you're most likely to change; the full list is in [app/core/config.py](app/core/config.py).

| Setting | Default | Purpose |
|---|---|---|
| `ENV` | `local` | `local`, `test`, `dev`, `staging` or `prod` |
| `SUPABASE_URL` | none | Verifies sign-in tokens against the project's public keys |
| `AUTH_MODE` | `jwt` | `disabled` skips sign-in; allowed only when `ENV` is `local` or `test` |
| `CORS_ORIGINS` | localhost 8080, 5173 | JSON list of websites allowed to call the API. Lovable domains are already allowed |
| `DATABASE_URL` | local Docker Postgres | |
| `REDIS_URL` | local Docker Redis | |
| `STORAGE_BACKEND` | `s3` (`local` in `.env.example`) | `local` keeps files in `backend/.data/` |
| `STORAGE_BUCKET`, `STORAGE_ENDPOINT_URL` | `documind-documents`, AWS | Set the endpoint for MinIO, R2 or another S3-compatible service |
| `AI_KEYS_MODE` | `user` | `user` or `platform`; see [AI keys](#ai-keys) |
| `JOB_KEY_SECRET` | none | Encrypts users' keys in background jobs. Required in `user` mode |
| `LLM_PROVIDER`, `EMBEDDING_PROVIDER` | `gemini` | Platform mode only: `gemini`, `openai_compatible` or `fake` |
| `GEMINI_API_KEY` | none | Platform mode only |
| `RERANKER` | `none` | `fastembed` turns on reranking. Needs `pip install -e ".[rerank]"`, or `EXTRAS=rerank` as a Docker build argument |
| `MAX_UPLOAD_MB`, `MAX_FILES_PER_REQUEST` | `25`, `10` | Upload limits |
| `RATE_LIMIT_CHAT_PER_MINUTE` | `30` | Per user. Uploads: `RATE_LIMIT_UPLOAD_PER_MINUTE` (20). Summaries and comparisons: `RATE_LIMIT_LLM_JOBS_PER_MINUTE` (10) |
| `SUPABASE_SERVICE_ROLE_KEY` | none | Turns on the [processing trace](#processing-trace) |

### Local and cloud profiles

`DOCUMIND_PROFILE` picks the settings file. Real environment variables always win over it.

| Profile | File | Use it for |
|---|---|---|
| `local` (default) | `.env`, with any values in `.env.local` taking priority | Docker Postgres and Redis, files on disk |
| `cloud` | `.env.cloud` only | Running your local code against cloud services |

```bash
make cloud-env                 # creates backend/.env.cloud; fill it in
make profile PROFILE=cloud     # shows which services would be used
make dev-api PROFILE=cloud
make dev-worker PROFILE=cloud
```

To use the AWS database from your computer:

- **Postgres:** open `make db-tunnel` (see [Connect to the database](deploy/README.md#connect-to-the-database-rds)) and use `localhost:5433` in `DATABASE_URL`. The example file's `15432` is a placeholder.
- **Redis:** there is no tunnel command for ElastiCache. Run `make deps-up` and set `REDIS_URL=redis://localhost:6379/0`. Your local API and worker then share a local queue, separate from the one on AWS.
- **S3:** set `STORAGE_REGION` to the region you deployed to (Terraform's default is `us-east-2`).

All these files are gitignored. On ECS no file is used: settings come from the task definition and Secrets Manager.

## Tests

```bash
make deps-up         # tests use the local Postgres and Redis
make test-backend
make lint-backend
```

Tests use fake models and a separate `documind_test` database, which they drop and recreate on each run. The `backend-ci` GitHub workflow runs the same tests and lint, and also validates Terraform and builds the image.

To change the database, edit `app/db/models.py`, then run `make migration NAME="describe change"`, check the generated file, and run `make migrate`.

## Deploy to AWS

The backend runs on ECS Fargate with RDS PostgreSQL, ElastiCache and S3, all created by Terraform. It costs roughly **$200–250 a month** at the dev defaults. After the one-time setup, `make ship` releases the current commit.

The [AWS deployment guide](deploy/README.md) covers setup, changing settings, rollback, connecting to the database and scaling.

## Where data lives

Data is split between two Postgres databases. App data is in **AWS RDS**. Accounts and website data are in your **Supabase project**. They're linked by the user ID: `owner_id` in RDS is the user's Supabase `auth.users.id`. `messages` and `collection_documents` have no `owner_id`; they belong to a conversation or collection that does.

### AWS RDS: database `documind`, schema `public`

Created by the Alembic migrations in `alembic/versions/` (run by `make migrate` locally and by `make ship` on AWS). Locally the same tables are in the Docker Postgres.

| Table | Purpose |
|---|---|
| `documents` | One row per uploaded file: name, type, size, `status` (`queued` → `ready` / `failed`), page and chunk counts, `embedding_model`, `purpose` (library or a temporary analysis upload). The file itself is in S3 at `storage_key` |
| `chunks` | The searchable pieces of each document: `content`, `page`, `chunk_index`, the `embedding` (pgvector, `vector(768)`) and `tsv` (full-text search) |
| `conversations` | One row per chat: title, owner, and the collection it's limited to, if any |
| `messages` | Chat history: `role` (`user` / `assistant`), `content` and `citations` (JSONB), linked by `conversation_id` |
| `jobs` | Background work and its progress: `kind` (`ingest`, `analysis`, `compare`), `status`, `progress`, `error` |
| `reviews` | Analysis and compare results (`content`, JSONB), with review `status`, reviewer notes and revisions |
| `instructions` | Each user's custom instructions per workflow (`chat`, `analysis`, `compare`) |
| `collections` | Named groups of documents |
| `collection_documents` | Which documents are in which collection |
| `alembic_version` | The migration the database is at |

pgvector is installed in the same database (schema `public`). The embeddings are searched through the HNSW index `ix_chunks_embedding_hnsw` (cosine) on `chunks`; most clients list it under **chunks → Indexes**, not under tables.

```sql
SELECT extname, extversion FROM pg_extension;                        -- vector should be listed
SELECT indexname FROM pg_indexes WHERE tablename = 'chunks';
SELECT c.title, m.role, left(m.content, 80), m.created_at
FROM conversations c JOIN messages m ON m.conversation_id = c.id
ORDER BY m.created_at DESC LIMIT 20;
```

### Supabase: database `postgres`

| Schema | Table | Purpose | Written by |
|---|---|---|---|
| `auth` | `users` | User accounts | Supabase Auth |
| `auth` | `sessions`, `refresh_tokens` | Signed-in sessions. A row is removed on sign-out | Supabase Auth |
| `public` | `profiles` | Usernames, for signing in with a username | A trigger on sign-up |
| `public` | `contact_submissions` | Contact form messages. Anyone can insert; only the owner can read | The website's contact form |
| `public` | `processing_runs` | Optional log of background task runs (see [Processing trace](#processing-trace)) | The workers |

The Table Editor opens on the `public` schema; switch the schema dropdown to `auth` to see users and sessions, or use **Authentication → Users**. Supabase manages the `auth` schema, so read from it but make changes through the dashboard.

### Elsewhere

| What | Where |
|---|---|
| Uploaded files | S3 bucket `<name>-documents-<account id>` (`STORAGE_BUCKET`); on disk in `STORAGE_LOCAL_PATH` locally |
| Queued background jobs | Redis (ElastiCache on AWS), in memory only |
| Users' AI keys | Not stored. They come with each request; background jobs carry them encrypted for a short time (see [AI keys](#ai-keys)) |
| Sessions on the backend | Not stored. The API only checks the Supabase token sent with each request |

## Processing trace

An optional log of every background task run, stored in the Supabase table `public.processing_runs`. It shows waiting tasks even when no worker is running.

To turn it on:

1. Run [docs/supabase-processing-runs.sql](../docs/supabase-processing-runs.sql) in the Supabase SQL Editor.
2. Set `SUPABASE_SERVICE_ROLE_KEY` (the `sb_secret_…` key) in `backend/.env`, then restart the API and workers. On AWS, put it in the secret from [step 4 of the deployment guide](deploy/README.md#steps), then run `make deploy`.

| Status | Meaning |
|---|---|
| `queued` | Waiting in Redis. A row that stays here usually means no worker is running |
| `started` | A worker picked it up. `wait_ms` is the time spent waiting. A row that stays here may mean the worker crashed |
| `succeeded`, `failed`, `retrying` | The run ended. `run_ms` is how long it took, and `error` holds any message |

Each retry gets its own row. A failed Supabase write is logged and never fails the job.

## Known limits

- **Scanned PDFs** aren't supported, because there is no OCR.
- **Keyword search uses English rules** for word endings and common words. In other languages, results rely more on meaning search.
- **File size:** 25 MB, 2,000 pages or 3 million characters per document by default.
- **Environments:** only `dev` has a Terraform folder. Another environment needs its own under `deploy/terraform/envs/`.

## Troubleshooting

| Problem | Fix |
|---|---|
| API stops with `AI_KEYS_MODE=user needs JOB_KEY_SECRET` | Set `JOB_KEY_SECRET` to 32+ random characters |
| `JWT auth needs SUPABASE_URL…` at start-up | Set `SUPABASE_URL` in `backend/.env` |
| `/readyz` shows a `storage` error | Set `STORAGE_BACKEND=local`. An older `.env` may point at MinIO on port 9000, which Docker Compose doesn't start |
| `/readyz` shows a `database` or `redis` error | Run `make deps-up`, then `make deps-ps` |
| The website doesn't reach your local API | Set `VITE_DOCUMIND_API_URL` in the root `.env.local` ([step 3](#quick-start)), then restart `make dev-frontend` |
| Documents stay at `queued` | Start the worker with `make dev-worker` |
| **428** even with `LLM_PROVIDER=fake` | Also set `AI_KEYS_MODE=platform`, then restart the API and worker |
| **401** `Invalid or expired token` | Sign in again, and check that `SUPABASE_URL` matches the website's Supabase project |
| Answers ignore some documents | They were indexed with another provider's model. Re-index them |
| `No text found. Scanned PDFs need OCR` | Scanned PDFs aren't supported. Run OCR on the file first |
| Port already in use | `make ports`, then `make kill-port PORT=8000` |
