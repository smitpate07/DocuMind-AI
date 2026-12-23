# DocuMind AI – Unlocking Document Intelligence

![frontend: React 19, TypeScript](https://img.shields.io/badge/frontend-React%2019%20%7C%20TypeScript-0969da)
![backend: FastAPI, Python 3.12+](https://img.shields.io/badge/backend-FastAPI%20%7C%20Python%203.12%2B-2ea44f)
![auth: Supabase](https://img.shields.io/badge/auth-Supabase-2ea44f)
![database: PostgreSQL, pgvector](https://img.shields.io/badge/database-PostgreSQL%20%7C%20pgvector-0969da)
![queue: Redis, Celery](https://img.shields.io/badge/queue-Redis%20%7C%20Celery-d73a49)
![AI: Gemini, OpenAI](https://img.shields.io/badge/AI-Gemini%20%7C%20OpenAI-8250df)
![workflows: LangGraph, LangChain](https://img.shields.io/badge/workflows-LangGraph%20%7C%20LangChain-1c3c3c)
![cloud: AWS ECS Fargate](https://img.shields.io/badge/cloud-AWS%20ECS%20Fargate-232f3e)
![infrastructure: Terraform, Docker](https://img.shields.io/badge/infrastructure-Terraform%20%7C%20Docker-8250df)
![CI/CD: GitHub Actions](https://img.shields.io/badge/CI%2FCD-GitHub%20Actions-ff9900)

**Talk to your documents.** Upload PDFs, Word or text files, then ask questions, summarise or compare them. Every answer cites the file and page it came from.

## The problem it solves

- **Finding facts in long documents is slow.** Ctrl+F only finds exact words. DocuMind searches by meaning *and* keyword.
- **AI chatbots make things up.** DocuMind answers only from your files, cites every point, and says when nothing supports an answer.
- **Comparing versions by hand misses changes.** DocuMind lists what's shared, different and unique across 2–5 documents.
- **Unchecked AI output is risky.** A person approves each summary or comparison before it becomes a PDF or Word report.
- **Confidential files need privacy.** Each user sees only their own data, and AI keys stay in the browser.

Useful for legal, finance, HR, research, purchasing and compliance teams.

## Microservices architecture

![DocuMind AI architecture, animated: Click (React) → Sign-in (Supabase) → API (FastAPI) → Background jobs (Redis, Celery) → Store & search (Postgres, S3) → AI answer (Gemini, OpenAI), streamed back with citations. Backend on AWS: CloudFront, load balancer, ECS Fargate, ElastiCache, Auto Scaling, RDS, S3, Secrets Manager, ECR, CloudWatch, IAM, VPC; deployed by GitHub Actions](docs/images/launch-workspace-flow.svg)

Lights go **red** (waiting) → **yellow** (working) → **green** (done). Green arrows are requests, yellow are background jobs, red sends signed-out users to sign in. The orange box is AWS.

## Services and why each is needed

| Service | Why it's needed |
|---|---|
| **Website** (React, TypeScript, TanStack, Tailwind on Lovable) | The workspace users upload, chat and review in. |
| **Supabase Auth** | Sign-in and signed tokens, so the API knows whose data to show. |
| **API** (FastAPI) | Single entry point: checks tokens, saves uploads, searches, streams answers. Stateless, so it scales out. |
| **Ingest worker** (Celery) | Reads, splits and indexes files in the background, so uploads return instantly. |
| **LLM worker** (Celery) | Writes summaries and comparisons on its own queue, so long AI jobs never block indexing. |
| **AI workflows** (LangGraph, LangChain) | Run Ask AI, Analyze and Compare as step-by-step graphs: Ask AI checks its sources and searches again when they don't fit; long documents are condensed in parallel. |
| **AI model** (Gemini or OpenAI) | Creates vectors and writes answers. Users bring their own key; it's never stored. |
| **PostgreSQL + pgvector** | One database for meaning search, keyword search, chats and reports. |
| **Redis** | Job queue, rate limits and cache. Memory-only, so job data never hits disk. |
| **Amazon S3** | Stores original files, private and encrypted. |
| **CloudFront** | Free HTTPS address for the API; the browser can't call plain HTTP. No caching. |
| **Load Balancer** (internal) | Sends traffic only to healthy API copies; not reachable from the internet. |
| **ECS Fargate** | Runs the API and both workers as containers, no servers to manage, auto-rollback on bad deploys. |
| **ECR** | Stores the versioned Docker image that ECS runs. |
| **RDS / ElastiCache** | Managed PostgreSQL and Redis-compatible Valkey, with backups and patching. |
| **Secrets Manager** | Injects passwords and keys at start-up, so none live in code. |
| **Auto Scaling + CloudWatch** | Logs, plus scaling the API on CPU and workers on queue length. |
| **IAM + VPC** | Least-privilege roles and a private network that keeps data off the internet. |
| **Terraform + GitHub Actions** | Infrastructure as code; tests and deploys via OIDC, with no stored AWS keys. |

## Local setup

Needs Docker, Python 3.12+, Node.js and `make` (Windows: `winget install ezwinports.make`, use Git Bash).

```bash
git clone <this-repo-url> && cd DocuMind-AI
make setup          # Postgres + Redis in Docker, Python env, packages, .env, tables, website packages
```

In `backend/.env`, set `SUPABASE_URL` to the `VITE_SUPABASE_URL` from the root `.env`. To run without an AI key, set `LLM_PROVIDER=fake` and `EMBEDDING_PROVIDER=fake`.

Then run each in its own terminal:

```bash
make dev-api        # http://localhost:8000/docs
make dev-worker
make dev-frontend   # http://localhost:8080
```

Run tests with `make test`.

## AWS setup

Costs about **$200–250/month** at dev sizes. `make tf-destroy` removes everything. Needs an AWS account, AWS CLI, Terraform 1.6+ and Docker.

1. Create a private S3 bucket for Terraform state. In `backend/deploy/terraform/envs/dev/`, copy `backend.hcl.example` → `backend.hcl` and set `bucket`.
2. Copy `terraform.tfvars.example` → `terraform.tfvars` and set `supabase_url` and `cors_origins` (your Lovable URL).
3. Create the infrastructure: `make tf-init && make tf-plan && make tf-apply`.
4. Optional: in the Secrets Manager secret named by `make tf-output` → `llm_secret_name`, add `SUPABASE_SERVICE_ROLE_KEY`.
5. Build, push and deploy: `make ship`. It runs the database migration and rolls back if the services are unhealthy.
6. In Lovable, set `VITE_DOCUMIND_API_URL` to `api_url` from `make tf-output`.

To deploy from GitHub instead, run the `backend-deploy` workflow. For day-to-day work, use `make status`, `make logs-api` and `make rollback`. Full details are in the [AWS deployment guide](backend/deploy/README.md).

## Project folders

| Folder | Contents |
|---|---|
| `src/` | Website |
| `backend/` | API, workers, migrations, AWS deployment |
| `Makefile` | All commands (`make help`) |

## Website

🌐 **Website:** [documind360.lovable.app](https://documind360.lovable.app)
