"""Test setup: real Postgres (pgvector) + Redis from docker compose, fake models, eager Celery, local storage."""

import os
import tempfile
import time

import jwt
import pytest

TEST_SECRET = "test-secret-that-is-long-enough-for-hs256-signing"
TEST_ISSUER = "https://test.supabase.co/auth/v1"

os.environ.update({
    "DOCUMIND_PROFILE": "local",  # tests never use the cloud profile
    "AI_KEYS_MODE": "platform",  # fake models; bring-your-own-key tests switch to "user" themselves
    "JOB_KEY_SECRET": "test-job-key-secret-0123456789abcdefghij",
    "ENV": "test",
    "AUTH_MODE": "jwt",
    "AUTH_JWT_SECRET": TEST_SECRET,
    "AUTH_ISSUER": TEST_ISSUER,
    "LLM_PROVIDER": "fake",
    "EMBEDDING_PROVIDER": "fake",
    "STORAGE_BACKEND": "local",
    "STORAGE_LOCAL_PATH": tempfile.mkdtemp(prefix="documind-test-"),
    "CELERY_TASK_ALWAYS_EAGER": "true",
    "RETRIEVAL_MIN_SIMILARITY": "0.05",
    # Environment variables override backend/.env: tests must never reach a real Supabase or model API.
    "SUPABASE_URL": "",
    "SUPABASE_SERVICE_ROLE_KEY": "",
    "GEMINI_API_KEY": "",
    "OPENAI_COMPATIBLE_API_KEY": "",
})
os.environ.setdefault("DATABASE_URL", "postgresql+psycopg://documind:documind@localhost:5432/documind_test")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/15")


def make_token(sub: str = "user-a", **overrides) -> str:
    claims = {"sub": sub, "aud": "authenticated", "iss": TEST_ISSUER, "role": "authenticated",
              "email": f"{sub}@example.com", "exp": int(time.time()) + 600, **overrides}
    return jwt.encode(claims, TEST_SECRET, algorithm="HS256")


def auth(sub: str = "user-a") -> dict[str, str]:
    return {"Authorization": f"Bearer {make_token(sub)}"}


@pytest.fixture(scope="session")
def database():
    from sqlalchemy import create_engine, text
    from sqlalchemy.engine import make_url

    url = make_url(os.environ["DATABASE_URL"])
    if not (url.database or "").endswith("_test"):
        pytest.exit(f"Refusing to run: tests drop and recreate the database; use a *_test database, "
                    f"not {url.database!r}", returncode=2)
    admin = create_engine(url.set(database="postgres"), isolation_level="AUTOCOMMIT")
    with admin.connect() as conn:
        conn.execute(text(f'DROP DATABASE IF EXISTS "{url.database}" WITH (FORCE)'))
        conn.execute(text(f'CREATE DATABASE "{url.database}"'))
    admin.dispose()

    from alembic.config import Config

    from alembic import command

    cfg = Config(os.path.join(os.path.dirname(__file__), "..", "alembic.ini"))
    cfg.set_main_option("script_location", os.path.join(os.path.dirname(__file__), "..", "alembic"))
    command.upgrade(cfg, "head")
    yield


@pytest.fixture
def client(database):
    from fastapi.testclient import TestClient
    from sqlalchemy import text

    from app.core.redis import get_redis
    from app.db.session import get_engine
    from app.main import app

    with get_engine().begin() as conn:
        conn.execute(text("TRUNCATE messages, conversations, collection_documents, collections, reviews, instructions, "
                          "jobs, chunks, documents CASCADE"))
    get_redis().flushdb()
    with TestClient(app) as c:
        yield c
