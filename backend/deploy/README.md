# Deploy DocuMind AI to AWS

How to create the AWS infrastructure, release the backend, run it day to day and connect to its database. For local setup, the API and settings, see the [backend README](../README.md).

Run every `make` command from the repo root, in a bash terminal (Git Bash on Windows). File paths below are relative to `backend/`.

**Contents:** [What Terraform creates](#what-terraform-creates) · [Steps](#steps) · [Change settings](#change-settings-on-aws) · [Day to day](#day-to-day) · [Connect to the database](#connect-to-the-database-rds) · [Scaling](#scaling)

## What Terraform creates

- **App:** ECS Fargate with one API service and two worker services. No servers to manage.
- **Entry point:** CloudFront gives the API a free HTTPS address, so no domain is needed. It reaches a private load balancer that has no public address. Nothing is cached.
- **Data:** RDS PostgreSQL 16, ElastiCache Valkey (TLS and password) and a private, encrypted S3 bucket.
- **Support:** a VPC across two zones, ECR, Secrets Manager, CloudWatch logs, IAM roles and an optional GitHub deploy role.

**Cost:** roughly **$200–250 a month** at the dev defaults: Fargate $90, RDS $50, NAT gateway $35, ElastiCache $25, load balancer $20, CloudFront $1–5. `make tf-destroy` removes everything, including the database.

## Steps

You need an AWS account, AWS CLI v2, Terraform 1.10+ (for S3 state locking) and Docker.

1. **State bucket:** create a private, versioned S3 bucket, because Terraform state contains generated passwords. In `deploy/terraform/envs/dev/`, copy `backend.hcl.example` to `backend.hcl` and set `bucket`. If the bucket isn't in `us-east-2`, also change `region` in `versions.tf`.
2. **Variables:** in the same folder, copy `terraform.tfvars.example` to `terraform.tfvars`. Set `supabase_url` and `cors_origins` (your website's URL).
3. **Infrastructure:** run `make tf-init`, `make tf-plan`, then `make tf-apply`. The services can't start until step 5 pushes an image.
4. **Secrets (optional):** add `SUPABASE_SERVICE_ROLE_KEY` to the secret named by `llm_secret_name` in `make tf-output`. `GEMINI_API_KEY` is needed only in platform mode. `JOB_KEY_SECRET` and the database and Redis passwords are generated for you.
5. **App:** run `make ship`. It builds and pushes the image, runs the database migration, then updates the services. If the migration fails, the services stay on the old version. If the new tasks are unhealthy, ECS rolls back.
6. **Website:** set `VITE_DOCUMIND_API_URL` in Lovable to `api_url` from `make tf-output`.

To deploy from GitHub instead, set `github_repository` and `github_oidc_provider_arn` in `terraform.tfvars`, add the variables listed at the top of [backend-deploy.yml](../../.github/workflows/backend-deploy.yml), and run that workflow.

## Change settings on AWS

1. **Settings:** add them to `extra_config` in `terraform.tfvars`, then run `make tf-plan` and `make tf-apply`. **Secrets:** edit them in Secrets Manager.
2. Run `make deploy`. Running services don't pick up either change until then.

`make deploy` uses the image for the current commit, which must already be pushed. For another one, use `make deploy IMAGE_TAG=<tag>`.

## Day to day

| Command | What it does |
|---|---|
| `make status` | Running and desired tasks per service |
| `make logs-api`, `make logs-worker`, `make logs-migrate` | CloudWatch logs |
| `make rollback` | Moves every service back one task definition revision. Database migrations are not reversed. Read the warning below first |
| `make db-tunnel` | Opens the private RDS database on `localhost:5433`. See [Connect to the database](#connect-to-the-database-rds) |
| `make db-password` | Prints the RDS password for your database client |
| `make db-tunnel-stop` | Stops a tunnel task left running, for example after closing the terminal without Ctrl+C |
| `make shell-api` | Shell in a running API task. Doesn't work at the moment: the app containers have a read-only root filesystem, which ECS Exec doesn't support |

> **Before `make rollback`:** the previous revision isn't always the previous release. After your first deploy, or after a `make tf-apply` that changed the task definitions, it can point to the `initial` image tag, which is never pushed, so the rollback fails. In that case run `make deploy IMAGE_TAG=<last good tag>`. This works only if no database migration was added since that version.

## Connect to the database (RDS)

The database has no public address. `make db-tunnel` starts a small, short-lived Fargate task (`<cluster>-db-tunnel`) inside the VPC and forwards a local port to RDS through it with AWS Session Manager. Nothing is opened to the internet.

**One-time setup**

1. Install the AWS Session Manager plugin. On Windows: `winget install Amazon.SessionManagerPlugin`, then reopen the terminal.
2. Check that your shell finds it: `session-manager-plugin --version`. In MSYS2 (UCRT64), which doesn't inherit the whole Windows PATH, add it yourself: `echo 'export PATH="$PATH:/c/Program Files/Amazon/SessionManagerPlugin/bin"' >> ~/.bashrc`.
3. Your AWS CLI credentials must be for the account Terraform deployed to, and `make tf-apply` must have run (it creates the tunnel task definition).

**Each time**

```bash
make db-tunnel       # takes about a minute; leave this terminal open
make db-password     # in a second terminal: the password for your client
```

Connect your client (DBeaver, pgAdmin, psql) with:

| Setting | Value |
|---|---|
| Host | `localhost` |
| Port | `5433` (change it with `make db-tunnel DB_LOCAL_PORT=…`) |
| Database | `documind` |
| User | `documind` |
| Password | output of `make db-password` |
| SSL | `require` |

```bash
psql "host=localhost port=5433 dbname=documind user=documind sslmode=require"
```

### From VS Code

1. Install the **PostgreSQL** extension by Microsoft (`ms-ossdata.vscode-pgsql`).
2. With the tunnel open, click the elephant icon in the Activity Bar, then **Add Connection**. Enter the values from the table above; SSL mode is under **Advanced**.
3. Tables are under **Databases → documind → Schemas → public → Tables**. To run SQL, right-click the database and choose **New Query**.

SQLTools with its PostgreSQL driver works too. Don't commit a `.vscode/settings.json` that contains the password.

### Close the tunnel

Press **Ctrl+C** in the tunnel terminal to close the tunnel and stop the task. If the terminal was closed some other way, run `make db-tunnel-stop`. A forgotten task stops itself after 8 hours.

To run local code against this database, see [Local and cloud profiles](../README.md#local-and-cloud-profiles).

### Connection problems

| Problem | Fix |
|---|---|
| `'session-manager-plugin' is not installed or not on PATH` | Steps 1–2 of the one-time setup |
| `Unable to describe task definition` / `ClientException` on `run-task` | Run `make tf-apply`; the tunnel task definition doesn't exist yet |
| `Tunnel task did not start` | Check the logs the message prints; usually the image pull failed (no NAT route) |
| `make` fails in a PowerShell terminal | Use Git Bash; the Makefile runs its commands with bash |
| Connected, but the tables are missing | A new database is empty until the first `make ship` runs the migrations |

## Scaling

| Service | Tasks | Scales on |
|---|---|---|
| API | 2–10 | CPU, target 65% |
| Ingest worker | 1–10 | More than 5 waiting files per worker |
| LLM worker | 1–6 | More than 4 waiting jobs per worker |

Workers publish queue lengths to CloudWatch every 30 seconds. A stopping worker gets up to 2 minutes to finish its task. If it can't, the task is delivered again and restarts; ingestion is safe to run twice.
