"""Bring-your-own AI keys: required per request, used per user, never stored, re-index on provider switch."""

import json
import logging
import time

import pytest
from conftest import auth
from sqlalchemy import text

from app.core.config import get_settings
from app.llm import keys as keys_mod
from app.llm.keys import AIKeyRejected, AIKeyRequired, AIKeys
from app.llm.providers import FakeEmbedder, fake_models

GEMINI_KEY = "AIza-test-gemini-key-0000000000000000"
OPENAI_KEY = "sk-test-openai-key-111111111111111111"
CONTRACT = ("contract.txt", b"Master Services Agreement. The payment term is 45 days from invoice.")


def headers(provider="gemini", key=GEMINI_KEY, user="user-a"):
    return {**auth(user), "X-AI-Provider": provider, "X-AI-Key": key}


@pytest.fixture
def byok(monkeypatch):
    """User-key mode with fake models; records which keys each model was built with."""
    monkeypatch.setattr(get_settings(), "ai_keys_mode", "user")
    used: list[tuple[str, AIKeys | None]] = []

    def chat_for(keys):
        if keys is None:
            raise AIKeyRequired("no key")
        used.append(("chat", keys))
        return fake_models()

    def embed_for(keys):
        if keys is None:
            raise AIKeyRequired("no key")
        used.append(("embed", keys))
        return FakeEmbedder()

    import app.rag.retrieval as retrieval
    import app.services.analysis as analysis
    import app.services.chat as chat
    import app.services.ingestion as ingestion

    monkeypatch.setattr(chat, "chat_models_for", chat_for)
    monkeypatch.setattr(analysis, "chat_models_for", chat_for)
    monkeypatch.setattr(ingestion, "embedder_for", embed_for)
    monkeypatch.setattr(retrieval, "embedder_for", embed_for)
    return used


def upload(client, h, purpose="library", files=(CONTRACT,)):
    return client.post(f"/api/documents?purpose={purpose}", headers=h,
                       files=[("files", (n, d, "text/plain")) for n, d in files])


def test_ai_features_require_a_key(client, byok):
    r = upload(client, auth())
    assert r.status_code == 428 and r.json()["code"] == "ai_key_required"
    assert client.post("/api/chat", headers=auth(), json={"question": "x"}).status_code == 428
    # Analysis-only uploads are just read, so they don't need a key.
    assert upload(client, auth(), purpose="analysis").status_code == 202
    r = upload(client, headers("groq", "gsk-test"))  # Groq is no longer supported
    assert r.status_code == 428 and "no longer supported" in r.json()["detail"]


def test_users_own_key_is_used_for_indexing_and_answers(client, byok):
    doc_id = upload(client, headers()).json()["documents"][0]["id"]
    doc = client.get(f"/api/documents/{doc_id}", headers=auth()).json()
    assert doc["status"] == "ready" and doc["embedding_model"].startswith("gemini:")
    body = client.post("/api/chat", headers=headers(), json={"question": "What is the payment term?"}).json()
    assert body["grounded"] and body["citations"][0]["document_id"] == doc_id
    assert {(kind, k.provider, k.api_key) for kind, k in byok} >= {("embed", "gemini", GEMINI_KEY),
                                                                    ("chat", "gemini", GEMINI_KEY)}


def test_key_is_never_stored_logged_or_returned(client, byok, caplog):
    caplog.set_level(logging.DEBUG)
    doc_id = upload(client, headers()).json()["documents"][0]["id"]
    r = client.post("/api/chat", headers=headers(), json={"question": "payment term"})
    job = client.post("/api/analyze", headers=headers(), json={"document_id": doc_id}).json()
    assert GEMINI_KEY not in r.text and GEMINI_KEY not in str(job)

    from app.db.session import get_engine
    with get_engine().connect() as conn:  # search every text/json column of every table
        tables = conn.execute(text("SELECT table_name, column_name FROM information_schema.columns "
                                   "WHERE table_schema='public' AND data_type IN ('text','character varying','jsonb')"))
        for table, column in tables:
            hit = conn.execute(text(f'SELECT count(*) FROM "{table}" WHERE "{column}"::text LIKE :k'),
                               {"k": f"%{GEMINI_KEY}%"}).scalar()
            assert hit == 0, f"API key found in {table}.{column}"
    assert GEMINI_KEY not in caplog.text


def test_switching_provider_needs_reindex(client, byok):
    doc_id = upload(client, headers()).json()["documents"][0]["id"]
    openai = headers("openai", OPENAI_KEY)

    # Vectors from Gemini can't be searched with OpenAI's model, so nothing is cited until re-indexing.
    assert client.post("/api/chat", headers=openai, json={"question": "payment term"}).json()["citations"] == []
    status = client.get("/api/ai-keys/status", headers=openai).json()
    assert status["embedding_model"].startswith("openai:") and status["reindex_needed"] == 1

    assert client.post("/api/documents/reindex", headers=openai).json() == {"queued": 1}
    assert client.get(f"/api/documents/{doc_id}", headers=auth()).json()["embedding_model"].startswith("openai:")
    assert client.get("/api/ai-keys/status", headers=openai).json()["reindex_needed"] == 0
    assert client.post("/api/chat", headers=openai, json={"question": "payment term"}).json()["citations"]


def test_key_check_endpoint(client, byok, monkeypatch):
    import app.api.ai_keys as api

    monkeypatch.setattr(api, "validate", lambda keys: None)
    r = client.post("/api/ai-keys/check", headers=auth(), json={"provider": "openai", "api_key": OPENAI_KEY})
    assert r.status_code == 200 and r.json()["embedding_model"].startswith("openai:") and OPENAI_KEY not in r.text

    def reject(keys):
        raise AIKeyRejected("OpenAI rejected the API key.")

    monkeypatch.setattr(api, "validate", reject)
    r = client.post("/api/ai-keys/check", headers=auth(), json={"provider": "openai", "api_key": "sk-bad"})
    assert r.status_code == 400 and r.json()["code"] == "ai_key_rejected" and "sk-bad" not in r.text
    r = client.post("/api/ai-keys/check", headers=auth(), json={"provider": "groq", "api_key": "gsk"})
    assert r.status_code == 428 and "Gemini or OpenAI" in r.json()["detail"]  # Groq was retired


def test_sealed_job_keys(monkeypatch):
    keys = AIKeys("openai", "sk-secret")
    token = keys_mod.seal(keys)
    assert "sk-secret" not in token  # encrypted
    assert keys_mod.unseal(token) == keys
    assert "sk-secret" not in repr(keys) and "sk-secret" not in str(keys)
    monkeypatch.setattr(get_settings(), "job_key_ttl_seconds", 1)
    time.sleep(2.1)
    with pytest.raises(AIKeyRequired, match="expired"):
        keys_mod.unseal(token)
    assert keys_mod.unseal(None) is None


def test_job_queued_with_a_retired_provider_asks_for_a_new_key():
    # A Groq job sealed before Groq support was removed must not crash the worker.
    legacy = keys_mod._fernet().encrypt(json.dumps({"p": "groq", "k": "gsk-old", "h": "hf_old"}).encode()).decode()
    with pytest.raises(AIKeyRequired, match="no longer supported"):
        keys_mod.unseal(legacy)


def test_job_without_valid_key_fails_cleanly(client, byok):
    from app.db.models import Job
    from app.db.session import session_scope
    from app.worker.tasks import ingest_document

    doc_id = upload(client, headers()).json()["documents"][0]["id"]
    with session_scope() as db:
        job = Job(owner_id="user-a", kind="ingest", status="queued", document_id=doc_id)
        db.add(job)
        db.flush()
        job_id = str(job.id)
    ingest_document.apply(args=[job_id], kwargs={"sealed_keys": "not-a-valid-token"})
    with session_scope() as db:
        failed = db.get(Job, job_id)
        assert failed.status == "failed" and "expired" in failed.error
