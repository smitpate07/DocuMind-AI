# DocuMind AI Backend

This is the backend for the DocuMind AI workspace (the Lovable frontend in this repo). It provides:

- Document upload (PDF, DOCX, TXT) with processing in the background
- Search that combines meaning-based and keyword matching
- Answers to questions, with citations to the source page
- Document analysis and comparison, with human review
- PDF and Word reports for approved results

## Architecture

```
Lovable frontend ── Supabase sign-in ──► access token (ES256)
      │  Authorization: Bearer <token>
      ▼
FastAPI (stateless, scales on CPU) ──► Postgres + pgvector     documents, chunks, vectors, keyword index,
      │                                                         conversations, jobs, reviews
      ├─► S3-compatible object storage                          original files
      └─► Redis ──► Celery workers (queue "ingest")             parse → chunk → embed → index
                └─► Celery workers (queue "llm")                analysis, comparison
                          │
                          └─► Gemini (default) or any OpenAI-compatible API (Groq, vLLM, Ollama, OpenAI)
```

**Why it runs on any cloud:**

- The app needs only a Postgres URL, a Redis URL, an S3-compatible bucket and an OIDC issuer.
- AWS (RDS, ElastiCache, S3, IAM task roles), GCP (Cloud SQL, Memorystore, GCS interop, Workload Identity) and Azure (Azure Database for PostgreSQL, Azure Cache for Redis, an S3 gateway) all provide these.
- On AWS it runs on **ECS Fargate** (`deploy/terraform`, `deploy/ecs`). That part is AWS-specific.

**Retrieval:**

1. pgvector cosine search (HNSW index) and Postgres full-text search run in parallel.
2. Reciprocal Rank Fusion merges the two result lists.
3. Optionally, a local cross-encoder reranks the results (`RERANKER=fastembed`).

**Citations:** the model must cite sources as `[S1]`, `[S2]` and so on. The API drops any citation ID that wasn't in the sources it sent the model. An answer with no valid citation comes back with `grounded: false`.

**Users:** each user's data is kept separate. Every table carries `owner_id`, which is the Supabase user ID from the token, and every query filters on it.

## Run locally (no image build)

You need Docker (only to pull and run the prebuilt Postgres and Redis images) and Python 3.12 or later.

```bash
cd backend
docker compose up -d                      # pgvector/pgvector:pg16 + redis:7-alpine
python -m venv .venv
.venv/Scripts/pip install -e ".[dev]"     # macOS/Linux: .venv/bin/...
cp .env.example .env                      # then edit; see below
.venv/Scripts/alembic upgrade head
.venv/Scripts/uvicorn app.main:app --port 8000
# second terminal (--pool=solo is needed on Windows):
.venv/Scripts/celery -A app.worker.celery_app worker -Q ingest,llm --pool=solo --loglevel INFO
```

For local `.env` settings:

- **Auth:** set `SUPABASE_URL` to the frontend's `VITE_SUPABASE_URL`. The backend verifies tokens against that project's public keys, so it needs no secret.
- **Storage:** `STORAGE_BACKEND=local` keeps files under `.data/`.
- **Models:** `LLM_PROVIDER=fake` and `EMBEDDING_PROVIDER=fake` let you test offline. For real models, set both to `gemini` and add `GEMINI_API_KEY`.
  - If you switch the embedding provider, re-upload or reprocess your documents. Vectors made by different embedding models can't be compared.

To run the frontend against this backend, from the repo root:

```bash
npm run dev      # the API URL defaults to http://localhost:8000; override with VITE_DOCUMIND_API_URL
```

API docs are at http://localhost:8000/docs (turned off when `ENV=prod`).

Tests run against the compose Postgres and Redis. They create and drop a separate `documind_test` database.

```bash
.venv/Scripts/pytest
.venv/Scripts/ruff check .
```

## Users' own AI keys (never stored)

Each user brings their own key. Supported providers:

| Provider | Answers and summaries | Indexing and search (embeddings, 768-dim) |
|---|---|---|
| **Gemini** | Gemini 2.5 Flash | `gemini-embedding-001` |
| **OpenAI** | GPT-4.1 mini | `text-embedding-3-small` |
| **Groq** | Llama 3.3 70B | `BAAI/bge-base-en-v1.5` via **Hugging Face** (needs an HF token too) |

**How keys are handled:**

- **Kept in the browser only.** The website keeps the key in `localStorage` if "Remember on this device" is ticked, otherwise in `sessionStorage`. It is removed on sign-out.
- **Sent per request.** The key travels with each AI request in the `X-AI-Provider`, `X-AI-Key` and `X-HF-Token` headers. The API uses it in memory for that request only.
- **Background jobs** (indexing, summaries, comparisons) carry the key **encrypted** with `JOB_KEY_SECRET`. The worker decrypts it in memory, and it expires after `JOB_KEY_TTL_SECONDS` (24 h).
- **Redis** runs memory-only, so job messages are never written to disk. Logs and monitoring show `****` instead of the key.
- **Never stored:** no database table, file or log line ever holds a key. A test searches every text column of every table and the captured logs to prove it.
- **Checked before saving.** `POST /api/ai-keys/check` makes one small call to the provider.

**Responses when a key is missing or rejected:**

- Missing key: **428** with `code: ai_key_required`.
- Key refused by the provider: **400** with `code: ai_key_rejected`.
- Either way, the website opens the key dialog.

**Switching provider:** every document records the embedding model that indexed it, and search only uses documents that match the current key's model. After a switch, the dialog offers to re-index the rest (`POST /api/documents/reindex`).

**Platform mode:** `AI_KEYS_MODE=platform` turns all of this off and uses the server's own `LLM_*` and `EMBEDDING_*` settings for everyone. Tests use this mode, with fake models.

## Local and cloud profiles

One setting, `DOCUMIND_PROFILE`, chooses which settings file the backend reads:

| Profile | Settings file | Uses |
|---|---|---|
| `local` (default) | `backend/.env.local`, or `backend/.env` if that file doesn't exist | Docker Postgres and Redis, files on disk, fake or Gemini models |
| `cloud` | `backend/.env.cloud` | Your cloud services: Supabase, Gemini, S3, and AWS Postgres/Redis through a tunnel |

```bash
make cloud-env                 # once: creates backend/.env.cloud from .env.cloud.example; fill it in
make profile PROFILE=cloud     # shows which file and services would be used
make dev-api PROFILE=cloud     # run the API against the cloud services
make dev-worker PROFILE=cloud
```

- Each profile's file is complete on its own, so a cloud run never picks up a local value by mistake.
- Both files are gitignored. Real environment variables always override the file.
- AWS Postgres and Redis sit in a private network, so open a tunnel to them first (e.g. AWS SSM port forwarding).
- In the cloud no file is used: on ECS, settings come from the task definition and Secrets Manager.
- Tests always use the `local` profile.

## API

All endpoints are under `/api` and need `Authorization: Bearer <Supabase access token>`.

| Area | Endpoints |
|---|---|
| Documents | `POST /documents?purpose=library\|analysis` (multipart `files`, 202). An `analysis` upload is only for Analyze/Compare: it's read but not indexed, not listed, and deleted after `ANALYSIS_UPLOAD_RETENTION_HOURS` (7 days). `GET /documents?purpose=library\|analysis\|all`, `GET/DELETE /documents/{id}`, `POST /documents/{id}/reprocess`, `GET /documents/{id}/pages/{n}` |
| Jobs | `GET /jobs`, `GET /jobs/{id}` |
| Chat | `POST /chat`, `POST /chat/stream` (SSE events: `meta`, `token`, `done`, `error`) |
| Conversations | `GET /conversations`, `GET/PUT/DELETE /conversations/{id}` |
| Analysis | `POST /analyze` `{document_id, focus?, revision_of?}` (202), `POST /compare` `{document_ids[2..5], focus?, revision_of?}` (202) |
| Reviews | `GET /reviews?status=`, `GET/PUT/DELETE /reviews/{id}`. `PUT` takes `status` (approved, rejected or changes_requested), `reviewer_notes` and `content` |
| Reports | `GET /reports`, `GET /reports/{id}/download?format=pdf\|docx` (approved reviews only) |
| Instructions | `GET /instructions`, `PUT /instructions/{chat\|analysis\|compare}` (your own preferences, added to the built-in rules) |

The health endpoints are outside `/api`:

- `GET /healthz`: liveness
- `GET /readyz`: database, Redis and storage checks
- `GET /metrics`: Prometheus metrics

## Deploy to AWS (ECS Fargate)

**What Terraform creates:**
- **Network:** a VPC across 2 availability zones, with public, private and database subnets and one NAT gateway.
- **ECS Fargate cluster** with three services: the API (2–10 tasks) and two Celery workers (`ingest` and `llm`). There are no servers to manage.
- **CloudFront + private Application Load Balancer.** CloudFront gives the API a free HTTPS address (`https://xxxx.cloudfront.net`), so no domain, certificate or DNS setup is needed. It reaches the load balancer through a VPC origin, so the load balancer has no public address. Nothing is cached.
- **Data:** RDS PostgreSQL 16 (pgvector), ElastiCache Valkey (TLS and password), and a private, encrypted S3 bucket.
- **Registry and secrets:** an ECR repository, plus two Secrets Manager entries that are passed into the tasks.
- **Logs and IAM:** CloudWatch logs, IAM task roles (no stored keys), and an optional GitHub deploy role (OIDC).

**Monthly cost:** expect about **$200–250 a month** for the dev defaults, plus Gemini usage:
- Fargate tasks: about $90
- RDS t4g.medium: about $50
- Load balancer: about $20
- CloudFront: about $1–5 at low traffic (pay per request and GB)
- NAT gateway: about $35
- ElastiCache t4g.small: about $25

**Steps:**

1. **Before the first run:** configure the remote state backend in `deploy/terraform/envs/dev/versions.tf`, because the state file holds generated passwords. Then copy `terraform.tfvars.example` to `terraform.tfvars` and set:
   - `supabase_url` and `cors_origins` (your Lovable URL)
2. **Infrastructure:**
   ```bash
   make tf-init
   make tf-plan
   make tf-apply
   ```
   The services start but can't run yet, because there's no image until step 4.
3. **Secrets:** fill in `GEMINI_API_KEY` and `SUPABASE_SERVICE_ROLE_KEY` in the `llm_secret_name` secret (`make tf-output`).
4. **Image and app:** run `make ship`. It builds the image, pushes it to ECR, then runs `deploy/ecs/deploy.sh`:
   1. registers new task definitions
   2. runs the database migration as a one-off task, and stops if it fails
   3. updates the services
   4. waits until they're healthy (ECS rolls back automatically if they aren't)

   The `backend-deploy` GitHub workflow does the same through OIDC.
5. **Frontend:** set `VITE_DOCUMIND_API_URL` in Lovable to `make tf-output` → `api_url` (the `https://….cloudfront.net` address). A new distribution takes a few minutes to go live.

**Day to day:**
- `make status`
- `make logs-api` or `make logs-worker`
- `make rollback`
- `make shell-api`, for a shell inside a running API task

**Scaling:**
- The API scales on CPU (target 65%), keeping at least 2 tasks.
- Each worker service scales on **backlog per worker**. Workers publish their Redis queue length to CloudWatch (`DocuMind/Queues`) every 30 s, and ECS adds workers when the backlog per worker passes 5 (ingest) or 4 (llm).
- Tasks are acknowledged only after they finish (`acks_late`, `prefetch=1`). When a worker is stopped, it has up to 2 minutes (the Fargate limit) to finish its current task. A longer task is redelivered later and runs again. Ingestion is safe to run twice.

## Processing trace (Supabase)

The API and workers record every run of a task in your Supabase table `public.processing_runs`. Each run is one row, and its status moves through these steps:

1. **queued:** the API put the task on the Redis queue. If no worker is running, the row stays at queued, so a backlog shows up in Supabase.
2. **started:** a worker picked the task up. The row records the worker's hostname and process ID, and how long the task waited in Redis (`wait_ms`).
3. **succeeded**, **failed** or **retrying:** the run ended. The row records the error message (`error`) and how long it ran (`run_ms`).

A retry, or a redelivery after a worker crash, is a new run and gets a new row. A crashed run's row stays at started, so you can still see that it happened.

Each row also stores the Celery task ID, the attempt number, the queue (`ingest` or `llm`), the broker (`redis`, or `rediss` with TLS), and the job, document and user it belongs to.

To set it up:

1. Run [docs/supabase-processing-runs.sql](../docs/supabase-processing-runs.sql) in your Supabase SQL Editor. It also upgrades a table created by an earlier version of the script.
2. Set `SUPABASE_SERVICE_ROLE_KEY` (the `sb_secret_…` key) in `backend/.env`, or on AWS in the `documind/<env>/llm` secret. Then restart the API and the workers.

When the key is missing, tracing is skipped. A Supabase write never fails a job, and it delays a step by at most a few seconds (`TRACKING_TIMEOUT_SECONDS`). If Supabase can't be reached, the API or worker logs a warning and that row is missing or not updated.

## Configuration

Every setting is an environment variable. See [app/core/config.py](app/core/config.py) and [.env.example](.env.example).
