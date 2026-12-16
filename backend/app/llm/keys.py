"""Bring-your-own AI keys. Keys are NEVER stored by the server (no database, no files, no logs).

- The browser keeps the user's key and sends it with each request in headers:
    X-AI-Provider: gemini | openai | groq      X-AI-Key: <key>      X-HF-Token: <token> (groq only)
- The API uses it in memory for that request only.
- Background jobs (indexing, summaries, comparisons) receive it inside the job message, encrypted with
  JOB_KEY_SECRET and valid for JOB_KEY_TTL_SECONDS. Redis keeps job messages in memory only (disk saving off).

AI_KEYS_MODE=platform skips all of this and uses the server's own provider settings (tests, local fake models).
"""

import base64
import hashlib
import json
from dataclasses import dataclass
from typing import Literal

from cryptography.fernet import Fernet, InvalidToken

from app.core.config import get_settings

Provider = Literal["gemini", "openai", "groq"]
PROVIDERS: tuple[str, ...] = ("gemini", "openai", "groq")
HEADER_PROVIDER, HEADER_KEY, HEADER_HF = "x-ai-provider", "x-ai-key", "x-hf-token"


class AIKeyRequired(RuntimeError):
    """No usable AI key came with the request. Message is safe to show to users."""


class AIKeyRejected(RuntimeError):
    """The provider refused the key (invalid, revoked, no quota). Message is safe to show to users."""


@dataclass(frozen=True)
class AIKeys:
    provider: Provider
    api_key: str
    hf_token: str | None = None

    def __repr__(self) -> str:  # never print keys, even in tracebacks or debug logs
        return f"AIKeys(provider={self.provider!r}, api_key=****, hf_token={'****' if self.hf_token else None})"

    __str__ = __repr__

    @property
    def embedding_id(self) -> str:
        """Which embedding model this key set indexes with. Vectors are only comparable within one id."""
        return embedding_id_for(self)


def embedding_id_for(keys: AIKeys | None) -> str:
    s = get_settings()
    if keys is None:  # platform mode: the server's own embedding settings
        return f"{s.embedding_provider}:{s.embedding_model}:{s.embedding_dimensions}"
    return {
        "gemini": f"gemini:{s.gemini_embedding_model}:{s.embedding_dimensions}",
        "openai": f"openai:{s.openai_embedding_model}:{s.embedding_dimensions}",
        "groq": f"huggingface:{s.hf_embedding_model}:{s.embedding_dimensions}",
    }[keys.provider]


def parse(provider: str | None, api_key: str | None, hf_token: str | None) -> AIKeys:
    provider = (provider or "").strip().lower()
    api_key = (api_key or "").strip()
    hf_token = (hf_token or "").strip() or None
    if provider not in PROVIDERS:
        raise AIKeyRequired("Choose an AI provider (Gemini, OpenAI or Groq) and add your API key in Profile.")
    if not api_key:
        raise AIKeyRequired("Add your API key in Profile → AI provider & key.")
    if len(api_key) > 512 or (hf_token and len(hf_token) > 512):
        raise AIKeyRequired("That API key looks too long.")
    if provider == "groq" and not hf_token:
        raise AIKeyRequired("Groq needs a Hugging Face token as well (used to index and search documents).")
    return AIKeys(provider=provider, api_key=api_key, hf_token=hf_token if provider == "groq" else None)  # type: ignore[arg-type]


def from_headers(headers) -> AIKeys:
    return parse(headers.get(HEADER_PROVIDER), headers.get(HEADER_KEY), headers.get(HEADER_HF))


# ------------------------------------------------------------------------- sealing keys for background jobs
def _fernet() -> Fernet:
    secret = get_settings().job_key_secret
    if not secret or len(secret) < 32:
        raise RuntimeError("JOB_KEY_SECRET (32+ random characters) is required when AI_KEYS_MODE=user")
    return Fernet(base64.urlsafe_b64encode(hashlib.sha256(secret.encode()).digest()))


def seal(keys: AIKeys | None) -> str | None:
    """Encrypt keys for a job message (None in platform mode)."""
    if keys is None:
        return None
    payload = {"p": keys.provider, "k": keys.api_key, "h": keys.hf_token}
    return _fernet().encrypt(json.dumps(payload).encode()).decode()


def unseal(token: str | None) -> AIKeys | None:
    """Decrypt keys inside a worker. Expired or tampered tokens raise AIKeyRequired. No token -> None (jobs that
    don't call an AI provider, e.g. reading an analysis-only upload, need no key)."""
    if not token:
        return None
    try:
        data = json.loads(_fernet().decrypt(token.encode(), ttl=get_settings().job_key_ttl_seconds))
    except InvalidToken as exc:
        raise AIKeyRequired("This job's AI key has expired. Please run it again from the workspace.") from exc
    return AIKeys(provider=data["p"], api_key=data["k"], hf_token=data.get("h"))
