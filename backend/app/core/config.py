"""Runtime settings. Everything comes from environment variables so the same image runs on any cloud.

Settings profiles (for running on a laptop): DOCUMIND_PROFILE picks one complete settings file.
  local (default)  .env.local, falling back to .env   -> Docker Postgres/Redis, local files
  cloud            .env.cloud                          -> cloud services (Supabase, Gemini, S3, tunnelled DB/Redis)
Real environment variables always win over the file. In the cloud (ECS task definitions + Secrets Manager)
no file is used: settings come from the environment, so leave DOCUMIND_PROFILE unset there.
"""

import os
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    env: Literal["local", "test", "dev", "staging", "prod"] = "local"
    log_level: str = "INFO"
    api_prefix: str = "/api"

    # --- CORS: exact origins plus an optional regex (Lovable preview domains change per branch).
    cors_origins: list[str] = Field(default_factory=lambda: ["http://localhost:8080", "http://localhost:5173"])
    cors_origin_regex: str | None = r"https://([a-z0-9-]+\.)*(lovable\.app|lovableproject\.com)"

    # --- Data stores
    database_url: str = "postgresql+psycopg://documind:documind@localhost:5432/documind"
    db_pool_size: int = 5
    db_max_overflow: int = 10
    redis_url: str = "redis://localhost:6379/0"
    celery_broker_url: str | None = None
    celery_result_backend: str | None = None
    celery_task_always_eager: bool = False

    # --- Object storage (any S3-compatible API: AWS S3, MinIO, GCS interop, Cloudflare R2, Ceph...)
    storage_backend: Literal["s3", "local"] = "s3"
    storage_bucket: str = "documind-documents"
    storage_endpoint_url: str | None = None  # None = AWS default endpoint
    storage_region: str = "us-east-1"
    storage_access_key_id: str | None = None  # None = default credential chain (ECS task role, AWS_PROFILE...)
    storage_secret_access_key: str | None = None
    storage_local_path: str = "./.data/storage"
    storage_create_bucket: bool = False  # local/dev convenience only

    # --- Auth: any OIDC/JWT issuer. Defaults target Supabase Auth.
    auth_mode: Literal["jwt", "disabled"] = "jwt"
    supabase_url: str | None = None  # derives JWKS URL + issuer when set
    auth_jwks_url: str | None = None
    auth_issuer: str | None = None
    auth_audience: str = "authenticated"
    auth_jwt_secret: str | None = None  # legacy HS256 shared secret (optional)
    auth_dev_user_id: str = "00000000-0000-0000-0000-000000000001"

    # --- Processing trace -> Supabase table public.processing_runs (written by workers, best-effort).
    # Enabled when SUPABASE_URL and this key are set. Secret key (sb_secret_...) or legacy service_role JWT.
    supabase_service_role_key: str | None = None
    tracking_timeout_seconds: float = 3.0

    # --- Worker autoscaling on AWS ECS: publish Redis queue lengths to CloudWatch (off elsewhere).
    queue_metrics_enabled: bool = False
    queue_metrics_interval_seconds: int = 30
    metrics_environment: str | None = None  # CloudWatch dimension; defaults to ENV

    # --- Model providers
    llm_provider: Literal["gemini", "openai_compatible", "fake"] = "gemini"
    llm_model: str = "gemini-2.5-flash"
    llm_fast_model: str | None = None  # used for query rewriting; defaults to llm_model
    llm_temperature: float = 0.0
    llm_timeout_seconds: float = 60.0
    gemini_api_key: str | None = None
    # OpenAI-compatible endpoints: Groq (default base URL), vLLM, Ollama, OpenAI, Azure OpenAI...
    openai_compatible_base_url: str = "https://api.groq.com/openai/v1"
    openai_compatible_api_key: str | None = None

    embedding_provider: Literal["gemini", "openai_compatible", "fake"] = "gemini"
    embedding_model: str = "gemini-embedding-001"
    embedding_dimensions: int = 768  # must match the DB column (see alembic migration)
    embedding_batch_size: int = 64

    # --- Bring-your-own keys. user: every user supplies their own Gemini / OpenAI / Groq key from the browser
    # (never stored by the server; see app/llm/keys.py). platform: the server's own LLM_/EMBEDDING_ settings.
    ai_keys_mode: Literal["user", "platform"] = "user"
    job_key_secret: str | None = None  # encrypts keys inside background job messages (32+ random chars)
    job_key_ttl_seconds: int = 86400   # a queued job's key stops working after this
    gemini_chat_model: str = "gemini-2.5-flash"
    gemini_fast_model: str = "gemini-2.5-flash-lite"
    gemini_embedding_model: str = "gemini-embedding-001"
    openai_base_url: str = "https://api.openai.com/v1"
    openai_chat_model: str = "gpt-4.1-mini"
    openai_fast_model: str = "gpt-4.1-mini"
    openai_embedding_model: str = "text-embedding-3-small"
    groq_base_url: str = "https://api.groq.com/openai/v1"
    groq_chat_model: str = "llama-3.3-70b-versatile"
    groq_fast_model: str = "llama-3.1-8b-instant"
    hf_embedding_model: str = "BAAI/bge-base-en-v1.5"  # 768-dimensional, matches the vector column
    hf_inference_url: str = "https://router.huggingface.co/hf-inference/models/{model}/pipeline/feature-extraction"

    # --- Ingestion limits
    max_upload_mb: int = 25
    max_files_per_request: int = 10
    max_pages: int = 2000
    max_document_chars: int = 3_000_000
    max_docx_uncompressed_mb: int = 200
    chunk_size: int = 1200
    chunk_overlap: int = 200
    analysis_upload_retention_hours: int = 168  # analysis-only uploads are deleted after this (7 days)

    # --- Retrieval
    retrieval_dense_candidates: int = 24
    retrieval_lexical_candidates: int = 24
    retrieval_min_similarity: float = 0.30
    retrieval_top_k: int = 6
    reranker: Literal["none", "fastembed"] = "none"
    reranker_model: str = "Xenova/ms-marco-MiniLM-L-6-v2"

    # --- Analysis / compare
    analysis_max_context_chars: int = 400_000
    analysis_map_group_chars: int = 60_000
    compare_max_documents: int = 5

    # --- Rate limits (per user, per minute)
    rate_limit_chat_per_minute: int = 30
    rate_limit_upload_per_minute: int = 20
    rate_limit_llm_jobs_per_minute: int = 10

    @model_validator(mode="after")
    def _derive(self) -> "Settings":
        if self.supabase_url:
            base = self.supabase_url.rstrip("/")
            self.auth_jwks_url = self.auth_jwks_url or f"{base}/auth/v1/.well-known/jwks.json"
            self.auth_issuer = self.auth_issuer or f"{base}/auth/v1"
        self.celery_broker_url = self.celery_broker_url or self.redis_url
        self.celery_result_backend = self.celery_result_backend or self.redis_url
        self.llm_fast_model = self.llm_fast_model or self.llm_model
        if self.auth_mode == "disabled" and self.env not in ("local", "test"):
            raise ValueError("AUTH_MODE=disabled is only allowed when ENV is local or test")
        if self.auth_mode == "jwt" and not (self.auth_jwks_url or self.auth_jwt_secret):
            raise ValueError("JWT auth needs SUPABASE_URL, AUTH_JWKS_URL or AUTH_JWT_SECRET")
        return self

    @property
    def max_upload_bytes(self) -> int:
        return self.max_upload_mb * 1024 * 1024


PROFILES = ("local", "cloud")


def profile_env_files(profile: str | None = None) -> tuple[str, ...]:
    """The settings file(s) for a profile. Each profile is complete on its own, so a cloud run never picks up a
    leftover local value (and vice versa)."""
    profile = (profile or os.environ.get("DOCUMIND_PROFILE") or "local").strip().lower()
    if profile not in PROFILES:
        raise ValueError(f"DOCUMIND_PROFILE must be one of {', '.join(PROFILES)} (got {profile!r})")
    if profile == "cloud":
        if not Path(".env.cloud").exists():
            raise RuntimeError("DOCUMIND_PROFILE=cloud needs backend/.env.cloud (copy .env.cloud.example)")
        return (".env.cloud",)
    return (".env", ".env.local")  # .env.local wins when both exist; .env kept for existing setups


def active_profile() -> str:
    return (os.environ.get("DOCUMIND_PROFILE") or "local").strip().lower()


@lru_cache
def get_settings() -> Settings:
    return Settings(_env_file=profile_env_files())
