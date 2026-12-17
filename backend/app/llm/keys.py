"""Bring-your-own AI keys. Keys are NEVER stored by the server (no database, no files, no logs).

- The browser keeps the user's key and sends it with each request in headers:
    X-AI-Provider: gemini | openai      X-AI-Key: <key>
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

Provider = Literal["gemini", "openai"]
PROVIDERS: tuple[str, ...] = ("gemini", "openai")
HEADER_PROVIDER, HEADER_KEY = "x-ai-provider", "x-ai-key"
# Providers that used to be supported. Browsers and queued jobs may still carry them for a while.
_RETIRED = {"groq": "Groq"}
_CHOOSE = "Choose an AI provider (Gemini or OpenAI) and add your API key in Profile → AI provider & key."


class AIKeyRequired(RuntimeError):
    """No usable AI key came with the request. Message is safe to show to users."""


class AIKeyRejected(RuntimeError):
    """The provider refused the key (invalid, revoked, no quota). Message is safe to show to users."""


@dataclass(frozen=True)
class AIKeys:
    provider: Provider
    api_key: str

    def __repr__(self) -> str:  # never print keys, even in tracebacks or debug logs
        return f"AIKeys(provider={self.provider!r}, api_key=****)"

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
    }[keys.provider]


def _check_provider(provider: str) -> None:
    if provider in _RETIRED:
        raise AIKeyRequired(f"{_RETIRED[provider]} is no longer supported. {_CHOOSE}")
    if provider not in PROVIDERS:
        raise AIKeyRequired(_CHOOSE)


def parse(provider: str | None, api_key: str | None) -> AIKeys:
    provider = (provider or "").strip().lower()
    api_key = (api_key or "").strip()
    _check_provider(provider)
    if not api_key:
        raise AIKeyRequired("Add your API key in Profile → AI provider & key.")
    if len(api_key) > 512:
        raise AIKeyRequired("That API key looks too long.")
    return AIKeys(provider=provider, api_key=api_key)  # type: ignore[arg-type]


def from_headers(headers) -> AIKeys:
    return parse(headers.get(HEADER_PROVIDER), headers.get(HEADER_KEY))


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
    payload = {"p": keys.provider, "k": keys.api_key}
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
    _check_provider(data["p"])  # a job queued before a provider was retired asks for a new key
    return AIKeys(provider=data["p"], api_key=data["k"])
