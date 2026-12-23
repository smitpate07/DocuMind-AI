# DocuMind AI: local development and deployment commands.
# Works in Git Bash on Windows (install make: `winget install ezwinports.make`) and on macOS/Linux.
#
#   make help                 list every target
#   make setup                one-time local setup
#   make dev-api / dev-worker / dev-frontend    one per terminal window
#   make dev-api PROFILE=cloud                  same, against cloud services (backend/.env.cloud)
#
# Deploy targets touch AWS and ask for confirmation first. Override the environment with ENV=prod etc.

SHELL := bash
.SHELLFLAGS := -eu -o pipefail -c
.DEFAULT_GOAL := help
MAKEFLAGS += --no-print-directory

# ------------------------------------------------------------------------------------------- Settings
ENV          ?= dev
# Settings profile for local runs: local (backend/.env.local or .env) | cloud (backend/.env.cloud)
PROFILE      ?= local
export DOCUMIND_PROFILE := $(PROFILE)
PYTHON       ?= python
BACKEND      := backend
# Windows venvs keep executables in Scripts/, macOS/Linux in bin/.
VENV_BIN     := $(if $(filter Windows_NT,$(OS)),.venv/Scripts,.venv/bin)
WORKER_POOL  ?= $(if $(filter Windows_NT,$(OS)),solo,prefork)
API_PORT     ?= 8000
TF_DIR       := $(BACKEND)/deploy/terraform/envs/$(ENV)
ECS_SCRIPTS  := $(BACKEND)/deploy/ecs
# Lazily evaluated (only when a deploy target uses them), so local targets never need terraform/aws.
IMAGE_TAG    ?= $(shell git rev-parse --short=12 HEAD)
AWS_REGION    = $(shell terraform -chdir=$(TF_DIR) output -raw region)
ECR_REPO      = $(shell terraform -chdir=$(TF_DIR) output -raw ecr_repository_url)
ECS_CLUSTER   = $(shell terraform -chdir=$(TF_DIR) output -raw cluster_name)
LOG_GROUP     = $(shell terraform -chdir=$(TF_DIR) output -raw log_group)
DB_ADDRESS    = $(shell terraform -chdir=$(TF_DIR) output -raw db_address)
APP_SECRET    = $(shell terraform -chdir=$(TF_DIR) output -raw app_secret_name)
DB_LOCAL_PORT ?= 5433

define confirm
@read -r -p "$(1) [y/N] " ans; if [ "$$ans" != "y" ] && [ "$$ans" != "Y" ]; then echo "Aborted."; exit 1; fi
endef

define need
@command -v $(1) >/dev/null 2>&1 || { echo "'$(1)' is not installed or not on PATH."; exit 1; }
endef

##@ Help
.PHONY: help
help: ## Show this help
	@awk 'BEGIN {FS = ":.*## "} /^##@/ {printf "\n\033[1m%s\033[0m\n", substr($$0, 5)} \
	  /^[a-zA-Z0-9_-]+:.*## / {printf "  \033[36m%-18s\033[0m %s\n", $$1, $$2}' $(MAKEFILE_LIST)
	@echo ""
	@echo "Variables: PROFILE=$(PROFILE) (local|cloud)  ENV=$(ENV)  API_PORT=$(API_PORT)  IMAGE_TAG=<git sha>  NAME=<migration name>  PORT=<port>"

##@ Local setup (one time)
.PHONY: setup venv install env fe-install profile cloud-env
setup: deps-up venv install env migrate fe-install ## Everything: deps, venv, packages, .env, DB tables, frontend deps
	@echo "Setup done. Now run: make dev-api | make dev-worker | make dev-frontend (one per window)"

venv: ## Create the backend Python virtualenv (backend/.venv)
	@if [ ! -d $(BACKEND)/.venv ]; then cd $(BACKEND) && $(PYTHON) -m venv .venv; else echo "venv exists"; fi

install: venv ## Install backend dependencies (incl. dev tools)
	cd $(BACKEND) && $(VENV_BIN)/python -m pip install --upgrade pip && $(VENV_BIN)/pip install -e ".[dev]"

profile: ## Show which settings profile and services the backend would use
	@cd $(BACKEND) && $(VENV_BIN)/python -c "from app.core.config import active_profile, profile_env_files, get_settings as g; s=g(); print('profile:', active_profile(), '| file(s):', ', '.join(profile_env_files())); print('env:', s.env, '| storage:', s.storage_backend, '| llm:', s.llm_provider, '| embeddings:', s.embedding_provider); print('database host:', s.database_url.split('@')[-1].split('/')[0]); print('redis host:', s.redis_url.split('@')[-1].split('/')[0])"

cloud-env: ## Create backend/.env.cloud from .env.cloud.example if it does not exist
	@if [ -f $(BACKEND)/.env.cloud ]; then echo "backend/.env.cloud exists (not overwritten)"; 	else cp $(BACKEND)/.env.cloud.example $(BACKEND)/.env.cloud && echo "Created backend/.env.cloud: fill in your cloud values"; fi

env: ## Create backend/.env from .env.example if it does not exist
	@if [ -f $(BACKEND)/.env ]; then echo "backend/.env exists (not overwritten)"; \
	else cp $(BACKEND)/.env.example $(BACKEND)/.env && echo "Created backend/.env: edit SUPABASE_URL and model settings"; fi

fe-install: ## Install frontend dependencies (bun if available, else npm)
	@if command -v bun >/dev/null 2>&1; then bun install; else npm install; fi

##@ Local dependencies (Postgres + Redis in Docker, prebuilt images only)
.PHONY: deps-up deps-down deps-reset deps-ps deps-logs db-shell redis-cli
deps-up: ## Start Postgres (pgvector) and Redis
	cd $(BACKEND) && docker compose up -d postgres redis

deps-down: ## Stop Postgres and Redis (data is kept)
	cd $(BACKEND) && docker compose down

deps-reset: ## Stop Postgres and Redis AND delete their data
	$(call confirm,Delete all local database and Redis data?)
	cd $(BACKEND) && docker compose down -v

deps-ps: ## Show dependency container status
	cd $(BACKEND) && docker compose ps

deps-logs: ## Follow dependency container logs
	cd $(BACKEND) && docker compose logs -f postgres redis

db-shell: ## Open psql in the local Postgres
	cd $(BACKEND) && docker compose exec postgres psql -U documind -d documind

redis-cli: ## Open redis-cli in the local Redis
	cd $(BACKEND) && docker compose exec redis redis-cli

##@ Database migrations
.PHONY: migrate migration migrate-down
migrate: ## Apply all migrations (alembic upgrade head)
	cd $(BACKEND) && $(VENV_BIN)/alembic upgrade head

migration: ## Create a new migration: make migration NAME="add something"
	@test -n "$(NAME)" || { echo 'Usage: make migration NAME="describe change"'; exit 1; }
	cd $(BACKEND) && $(VENV_BIN)/alembic revision --autogenerate -m "$(NAME)"

migrate-down: ## Roll back the last migration
	$(call confirm,Roll back the last local migration?)
	cd $(BACKEND) && $(VENV_BIN)/alembic downgrade -1

##@ Run locally (one per terminal window, Ctrl+C to stop)
.PHONY: dev-api dev-worker dev-frontend
dev-api: ## API with auto-reload on http://localhost:$(API_PORT) (docs at /docs)
	cd $(BACKEND) && $(VENV_BIN)/uvicorn app.main:app --port $(API_PORT) --reload

dev-worker: ## Celery worker for the ingest + llm queues
	cd $(BACKEND) && $(VENV_BIN)/celery -A app.worker.celery_app worker -Q ingest,llm --pool=$(WORKER_POOL) --loglevel INFO

dev-frontend: ## Frontend dev server on http://localhost:8080 (workspace at /workspace)
	npm run dev

##@ Model provider switch (edits backend/.env; restart dev-api and dev-worker afterwards)
.PHONY: use-fake use-gemini
use-fake: ## Offline fake models (no API key needed)
	sed -i 's/^LLM_PROVIDER=.*/LLM_PROVIDER=fake/; s/^EMBEDDING_PROVIDER=.*/EMBEDDING_PROVIDER=fake/' $(BACKEND)/.env
	@echo "Using fake models. Restart dev-api/dev-worker and re-upload documents."

use-gemini: ## Gemini models (GEMINI_API_KEY must be set in backend/.env)
	@grep -qE '^GEMINI_API_KEY=.+' $(BACKEND)/.env || { echo "Add GEMINI_API_KEY=... to backend/.env first."; exit 1; }
	sed -i 's/^LLM_PROVIDER=.*/LLM_PROVIDER=gemini/; s/^EMBEDDING_PROVIDER=.*/EMBEDDING_PROVIDER=gemini/' $(BACKEND)/.env
	@echo "Using Gemini. Restart dev-api/dev-worker and re-upload documents (embeddings changed)."

##@ Quality
.PHONY: check test test-backend test-frontend lint lint-backend typecheck fix
check: ## Readiness of the running API (database, redis, storage)
	@curl -fsS http://localhost:$(API_PORT)/readyz && echo || { echo "API not ready (is make dev-api running?)"; exit 1; }

test: test-backend test-frontend ## All tests

test-backend: ## Backend tests (needs deps-up; uses a separate documind_test database; always local profile)
	cd $(BACKEND) && DOCUMIND_PROFILE=local $(VENV_BIN)/pytest

test-frontend: ## Frontend tests
	npx vitest run

lint: lint-backend typecheck ## Backend lint + frontend typecheck

lint-backend: ## Ruff lint for the backend
	cd $(BACKEND) && $(VENV_BIN)/ruff check .

typecheck: ## TypeScript typecheck for the frontend
	npx tsc --noEmit

fix: ## Auto-fix backend lint issues
	cd $(BACKEND) && $(VENV_BIN)/ruff check . --fix

##@ Troubleshooting
.PHONY: ports kill-port clean
ports: ## Show what is listening on the app ports (8000, 8080, 5432, 6379)
	@netstat -ano 2>/dev/null | grep -E ":(8000|8080|5432|6379) .*(LISTEN|LISTENING)" || echo "Nothing listening on 8000/8080/5432/6379"

kill-port: ## Stop the process listening on a port: make kill-port PORT=8000
	@test -n "$(PORT)" || { echo "Usage: make kill-port PORT=8000"; exit 1; }
	@pids=$$(netstat -ano | grep -E ":$(PORT) .*(LISTEN|LISTENING)" | awk '{print $$NF}' | sort -u); \
	if [ -z "$$pids" ]; then echo "Nothing listening on $(PORT)"; exit 0; fi; \
	for pid in $$pids; do \
	  if [ "$(OS)" = "Windows_NT" ]; then taskkill //PID $$pid //F; else kill $$pid; fi; \
	done

clean: ## Delete local uploads/logs (backend/.data) and caches
	$(call confirm,Delete backend/.data (local uploaded files and logs) and caches?)
	rm -rf $(BACKEND)/.data $(BACKEND)/.pytest_cache $(BACKEND)/.ruff_cache
	find $(BACKEND) -name __pycache__ -type d -prune -exec rm -rf {} +

##@ Deployment: validation (no AWS changes)
.PHONY: validate tf-fmt tf-validate
validate: tf-fmt tf-validate ## Check Terraform formatting and validity

tf-fmt: ## terraform fmt -check
	$(call need,terraform)
	terraform fmt -check -recursive $(BACKEND)/deploy/terraform

tf-validate: ## terraform init (no backend) + validate
	$(call need,terraform)
	terraform -chdir=$(TF_DIR) init -backend=false -input=false >/dev/null
	terraform -chdir=$(TF_DIR) validate

##@ Deployment: infrastructure (Terraform, ENV=$(ENV))
.PHONY: tf-init tf-plan tf-apply tf-output tf-destroy
tf-init: ## terraform init for the environment (state bucket name from envs/<env>/backend.hcl)
	$(call need,terraform)
	@test -f $(TF_DIR)/backend.hcl || { echo "Missing $(TF_DIR)/backend.hcl - copy backend.hcl.example and set the bucket."; exit 1; }
	terraform -chdir=$(TF_DIR) init -backend-config=backend.hcl

tf-plan: ## Show planned infrastructure changes
	$(call need,terraform)
	terraform -chdir=$(TF_DIR) plan -out=tfplan

tf-apply: ## Apply the saved plan (run tf-plan first). Costs money.
	$(call need,terraform)
	@test -f $(TF_DIR)/tfplan || { echo "No saved plan. Run: make tf-plan ENV=$(ENV)"; exit 1; }
	$(call confirm,Apply the Terraform plan to AWS environment '$(ENV)'?)
	terraform -chdir=$(TF_DIR) apply tfplan
	rm -f $(TF_DIR)/tfplan

tf-output: ## Show Terraform outputs
	$(call need,terraform)
	terraform -chdir=$(TF_DIR) output

tf-destroy: ## Destroy ALL infrastructure of the environment
	$(call need,terraform)
	$(call confirm,DESTROY every AWS resource of environment '$(ENV)' including the database?)
	@read -r -p "Type the environment name to confirm: " env; [ "$$env" = "$(ENV)" ] || { echo "Aborted."; exit 1; }
	terraform -chdir=$(TF_DIR) destroy

##@ Deployment: container image
.PHONY: image-build ecr-login image-push
image-build: ## Build the backend image (linux/amd64) tagged with the git SHA
	$(call need,docker)
	@git diff --quiet HEAD -- $(BACKEND) || echo "Warning: backend has uncommitted changes; tag $(IMAGE_TAG) won't match the code."
	docker build --platform linux/amd64 -t documind-backend:$(IMAGE_TAG) $(BACKEND)

ecr-login: ## Log Docker in to the environment's ECR registry
	$(call need,aws)
	aws ecr get-login-password --region $(AWS_REGION) | docker login --username AWS --password-stdin $(firstword $(subst /, ,$(ECR_REPO)))

image-push: ecr-login ## Tag and push the image to ECR
	$(call confirm,Push documind-backend:$(IMAGE_TAG) to $(ECR_REPO)?)
	docker tag documind-backend:$(IMAGE_TAG) $(ECR_REPO):$(IMAGE_TAG)
	docker push $(ECR_REPO):$(IMAGE_TAG)

##@ Deployment: app on ECS Fargate (ENV=$(ENV))
.PHONY: deploy ship status logs-api logs-worker logs-migrate rollback shell-api db-tunnel db-tunnel-stop db-password
deploy: ## Roll out IMAGE_TAG: new task revisions -> DB migration -> services (auto-rollback if unhealthy)
	$(call need,aws)
	$(call confirm,Deploy image tag $(IMAGE_TAG) to '$(ENV)'?)
	bash $(ECS_SCRIPTS)/deploy.sh $(ECS_CLUSTER) $(ECR_REPO):$(IMAGE_TAG) $(AWS_REGION)

ship: image-build image-push deploy ## Build, push and deploy the current commit

status: ## Running vs desired tasks and rollout state per service
	$(call need,aws)
	aws ecs describe-services --region $(AWS_REGION) --cluster $(ECS_CLUSTER) --services $(ECS_CLUSTER)-api $(ECS_CLUSTER)-worker-ingest $(ECS_CLUSTER)-worker-llm --query "services[].{service:serviceName,running:runningCount,desired:desiredCount,rollout:deployments[0].rolloutState}" --output table

logs-api: ## Follow API logs (CloudWatch)
	aws logs tail $(LOG_GROUP) --region $(AWS_REGION) --follow --log-stream-name-prefix api

logs-worker: ## Follow worker logs (both queues)
	aws logs tail $(LOG_GROUP) --region $(AWS_REGION) --follow --log-stream-name-prefix worker

logs-migrate: ## Show the latest database migration logs
	aws logs tail $(LOG_GROUP) --region $(AWS_REGION) --since 1h --log-stream-name-prefix migrate

rollback: ## Put every service back on its previous task revision
	$(call need,aws)
	$(call confirm,Roll back all services in '$(ENV)' to their previous revision?)
	bash $(ECS_SCRIPTS)/rollback.sh $(ECS_CLUSTER) $(AWS_REGION)

shell-api: ## Open a shell inside a running API task (ECS Exec; needs the AWS Session Manager plugin)
	$(call need,aws)
	aws ecs execute-command --region $(AWS_REGION) --cluster $(ECS_CLUSTER) --container app --interactive --command /bin/sh --task $(shell aws ecs list-tasks --region $(AWS_REGION) --cluster $(ECS_CLUSTER) --service-name $(ECS_CLUSTER)-api --query "taskArns[0]" --output text)

db-tunnel: ## Reach the private RDS database on localhost:5433 (DB_LOCAL_PORT) via a short-lived tunnel task (needs the Session Manager plugin)
	$(call need,aws)
	$(call need,session-manager-plugin)
	@region=$(AWS_REGION); cluster=$(ECS_CLUSTER); db=$(DB_ADDRESS); \
	net=$$(aws ecs describe-services --region $$region --cluster $$cluster --services $$cluster-api --query "services[0].networkConfiguration" --output json); \
	task=$$(aws ecs run-task --region $$region --cluster $$cluster --launch-type FARGATE --task-definition $$cluster-db-tunnel \
	  --enable-execute-command --network-configuration "$$net" --started-by db-tunnel --query "tasks[0].taskArn" --output text); \
	trap 'echo "Stopping tunnel task..."; aws ecs stop-task --region "$$region" --cluster "$$cluster" --task "$$task" --reason "db-tunnel closed" >/dev/null || echo "Could not stop it; run: make db-tunnel-stop"' EXIT; \
	trap 'exit 130' INT TERM; \
	echo "Starting tunnel task $${task##*/} (about a minute)..."; \
	aws ecs wait tasks-running --region $$region --cluster $$cluster --tasks "$$task" \
	  || { echo "Tunnel task did not start. Logs: aws logs tail $(LOG_GROUP) --region $$region --since 15m --log-stream-name-prefix db-tunnel"; exit 1; }; \
	agent=; for i in $$(seq 1 24); do \
	  agent=$$(aws ecs describe-tasks --region $$region --cluster $$cluster --tasks "$$task" --query "tasks[0].containers[0].managedAgents[?name=='ExecuteCommandAgent'].lastStatus | [0]" --output text); \
	  [ "$$agent" = RUNNING ] && break; sleep 5; \
	done; \
	[ "$$agent" = RUNNING ] || { echo "Session Manager agent not ready (status: $$agent)."; exit 1; }; \
	runtime=$$(aws ecs describe-tasks --region $$region --cluster $$cluster --tasks "$$task" --query "tasks[0].containers[0].runtimeId" --output text); \
	echo "Tunnel: localhost:$(DB_LOCAL_PORT) -> $$db:5432. Leave this running; Ctrl+C closes it and stops the task."; \
	aws ssm start-session --region $$region --target "ecs:$${cluster}_$${task##*/}_$$runtime" \
	  --document-name AWS-StartPortForwardingSessionToRemoteHost \
	  --parameters "{\"host\":[\"$$db\"],\"portNumber\":[\"5432\"],\"localPortNumber\":[\"$(DB_LOCAL_PORT)\"]}"

db-tunnel-stop: ## Stop tunnel tasks left running (e.g. the terminal was closed instead of Ctrl+C)
	$(call need,aws)
	@region=$(AWS_REGION); cluster=$(ECS_CLUSTER); \
	tasks=$$(aws ecs list-tasks --region $$region --cluster $$cluster --started-by db-tunnel --query "taskArns[]" --output text); \
	if [ -z "$$tasks" ] || [ "$$tasks" = None ]; then echo "No tunnel tasks running."; exit 0; fi; \
	for t in $$tasks; do aws ecs stop-task --region $$region --cluster $$cluster --task "$$t" --reason "make db-tunnel-stop" --query "task.taskArn" --output text; done

db-password: ## Print the RDS password (from Secrets Manager) for your database client. Don't paste it anywhere else.
	$(call need,aws)
	@aws secretsmanager get-secret-value --region $(AWS_REGION) --secret-id $(APP_SECRET) --query SecretString --output text \
	  | $(PYTHON) -c "import json,sys,urllib.parse as u; print(u.unquote(u.urlsplit(json.load(sys.stdin)['DATABASE_URL']).password))"
