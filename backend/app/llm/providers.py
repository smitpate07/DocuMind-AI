"""Model providers behind two tiny interfaces so the rest of the code never imports a vendor SDK.

Clients are built per request / per job from the user's own key (bring-your-own-key, see app/llm/keys.py) and
are never cached, so a key lives in memory only while it is being used.

  user keys      gemini  -> Gemini chat + Gemini embeddings
                 openai  -> OpenAI chat + OpenAI embeddings
                 groq    -> Groq chat + Hugging Face embeddings (the user also supplies an HF token)
  platform mode  the server's own LLM_PROVIDER / EMBEDDING_PROVIDER settings (gemini, openai_compatible, fake)

All embedders return 768-dimensional, unit-length vectors (the database column size).
"""

from __future__ import annotations

import functools
import hashlib
import inspect
import json
import logging
import math
import re
from collections.abc import Iterator
from functools import lru_cache
from typing import Protocol

import httpx
from tenacity import retry, retry_if_exception, stop_after_attempt, wait_exponential_jitter

from app.core.config import get_settings
from app.llm.keys import AIKeyRejected, AIKeyRequired, AIKeys

log = logging.getLogger(__name__)
ChatMessage = dict[str, str]  # {"role": "user" | "assistant", "content": str}
_RETRYABLE = {408, 409, 429, 500, 502, 503, 504}
_AUTH_FAILED = {401, 403}
PROVIDER_NAMES = {"gemini": "Gemini", "openai": "OpenAI", "groq": "Groq", "huggingface": "Hugging Face"}


class ProviderError(RuntimeError):
    """A model call failed after retries. Message is safe to show to users."""


class ChatModel(Protocol):
    name: str

    def complete(self, system: str, messages: list[ChatMessage], *, json_mode: bool = False,
                 fast: bool = False) -> str: ...

    def stream(self, system: str, messages: list[ChatMessage]) -> Iterator[str]: ...


class Embedder(Protocol):
    def embed_documents(self, texts: list[str]) -> list[list[float]]: ...
    def embed_query(self, text: str) -> list[float]: ...


def _status(exc: BaseException) -> int | None:
    code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
    if code is None and isinstance(exc, httpx.HTTPStatusError):
        code = exc.response.status_code
    return code if isinstance(code, int) else None


def _is_retryable(exc: BaseException) -> bool:
    code = _status(exc)
    if code is not None:
        return code in _RETRYABLE
    return exc.__class__.__name__ in {"APIConnectionError", "APITimeoutError", "ConnectError", "ReadTimeout",
                                      "ConnectTimeout", "RemoteProtocolError"}


_retry = retry(retry=retry_if_exception(_is_retryable), stop=stop_after_attempt(4),
               wait=wait_exponential_jitter(initial=1, max=20), reraise=True)


def _is_key_failure(exc: BaseException) -> bool:
    code = _status(exc)
    if code in _AUTH_FAILED:
        return True
    # Gemini reports an invalid key as 400 INVALID_ARGUMENT "API key not valid".
    text = str(exc).lower()
    return code == 400 and ("api key" in text or "api_key" in text)


def _key_errors(vendor: str):
    """Turn 'bad key' responses (401/403) into AIKeyRejected with a clear, key-free message.
    Works for plain functions and for streaming (generator) functions, where errors surface while iterating."""
    def rejected() -> AIKeyRejected:
        return AIKeyRejected(f"{PROVIDER_NAMES.get(vendor, vendor)} rejected the API key. "
                             "Check it in Profile → AI provider & key.")

    def wrap(fn):
        if inspect.isgeneratorfunction(fn):
            @functools.wraps(fn)
            def gen(*args, **kwargs):
                try:
                    yield from fn(*args, **kwargs)
                except Exception as exc:
                    if _is_key_failure(exc):
                        raise rejected() from None
                    raise
            return gen

        @functools.wraps(fn)
        def inner(*args, **kwargs):
            try:
                return fn(*args, **kwargs)
            except Exception as exc:
                if _is_key_failure(exc):
                    raise rejected() from None
                raise
        return inner
    return wrap


def _normalize(vec: list[float]) -> list[float]:
    norm = math.sqrt(sum(v * v for v in vec)) or 1.0
    return [v / norm for v in vec]


# ----------------------------------------------------------------------------------------------- Gemini
class GeminiChat:
    def __init__(self, api_key: str | None = None, model: str | None = None, fast_model: str | None = None) -> None:
        from google import genai
        from google.genai import types

        s = get_settings()
        api_key = api_key or s.gemini_api_key
        if not api_key:
            raise ProviderError("GEMINI_API_KEY is not configured")
        self._types = types
        self._client = genai.Client(api_key=api_key,
                                    http_options=types.HttpOptions(timeout=int(s.llm_timeout_seconds * 1000)))
        self.name = model or s.llm_model
        self._fast = fast_model or s.llm_fast_model or self.name
        self._temperature = s.llm_temperature

    def _contents(self, messages: list[ChatMessage]) -> list[dict]:
        return [{"role": "model" if m["role"] == "assistant" else "user", "parts": [{"text": m["content"]}]}
                for m in messages]

    def _config(self, system: str, json_mode: bool):
        return self._types.GenerateContentConfig(
            system_instruction=system, temperature=self._temperature,
            response_mime_type="application/json" if json_mode else None)

    @_key_errors("gemini")
    @_retry
    def complete(self, system: str, messages: list[ChatMessage], *, json_mode: bool = False,
                 fast: bool = False) -> str:
        resp = self._client.models.generate_content(model=self._fast if fast else self.name,
                                                    contents=self._contents(messages),
                                                    config=self._config(system, json_mode))
        return resp.text or ""

    @_key_errors("gemini")
    def stream(self, system: str, messages: list[ChatMessage]) -> Iterator[str]:
        for chunk in self._client.models.generate_content_stream(model=self.name,
                                                                 contents=self._contents(messages),
                                                                 config=self._config(system, False)):
            if chunk.text:
                yield chunk.text


class GeminiEmbedder:
    def __init__(self, api_key: str | None = None, model: str | None = None) -> None:
        from google import genai
        from google.genai import types

        s = get_settings()
        api_key = api_key or s.gemini_api_key
        if not api_key:
            raise ProviderError("GEMINI_API_KEY is not configured")
        self._types = types
        self._client = genai.Client(api_key=api_key)
        self._model = model or s.embedding_model
        self._dim = s.embedding_dimensions
        self._batch = s.embedding_batch_size

    @_key_errors("gemini")
    @_retry
    def _embed(self, texts: list[str], task_type: str) -> list[list[float]]:
        resp = self._client.models.embed_content(
            model=self._model, contents=texts,
            config=self._types.EmbedContentConfig(task_type=task_type, output_dimensionality=self._dim))
        # Reduced-dimension Gemini embeddings are not unit length; normalise for cosine search.
        return [_normalize(list(e.values)) for e in resp.embeddings]

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        out: list[list[float]] = []
        for i in range(0, len(texts), self._batch):
            out.extend(self._embed(texts[i:i + self._batch], "RETRIEVAL_DOCUMENT"))
        return out

    def embed_query(self, text: str) -> list[float]:
        return self._embed([text], "RETRIEVAL_QUERY")[0]


# ------------------------------------------------------------------------- OpenAI-compatible (OpenAI, Groq)
def _openai_client(base_url: str, api_key: str | None):
    from openai import OpenAI

    if not api_key:
        raise ProviderError("No API key is configured for this provider")
    return OpenAI(base_url=base_url, api_key=api_key, timeout=get_settings().llm_timeout_seconds, max_retries=3)


class OpenAICompatibleChat:
    def __init__(self, api_key: str | None = None, base_url: str | None = None, model: str | None = None,
                 fast_model: str | None = None, vendor: str = "openai") -> None:
        s = get_settings()
        self._client = _openai_client(base_url or s.openai_compatible_base_url,
                                      api_key or s.openai_compatible_api_key)
        self.name = model or s.llm_model
        self._fast = fast_model or s.llm_fast_model or self.name
        self._temperature = s.llm_temperature
        self.complete = _key_errors(vendor)(self._complete)  # type: ignore[method-assign]
        self.stream = _key_errors(vendor)(self._stream)  # type: ignore[method-assign]

    def _complete(self, system: str, messages: list[ChatMessage], *, json_mode: bool = False,
                  fast: bool = False) -> str:
        extra = {"response_format": {"type": "json_object"}} if json_mode else {}
        resp = self._client.chat.completions.create(
            model=self._fast if fast else self.name, temperature=self._temperature,
            messages=[{"role": "system", "content": system}, *messages], **extra)
        return resp.choices[0].message.content or ""

    def _stream(self, system: str, messages: list[ChatMessage]) -> Iterator[str]:
        stream = self._client.chat.completions.create(
            model=self.name, temperature=self._temperature, stream=True,
            messages=[{"role": "system", "content": system}, *messages])
        for chunk in stream:
            if chunk.choices and chunk.choices[0].delta.content:
                yield chunk.choices[0].delta.content


class OpenAICompatibleEmbedder:
    def __init__(self, api_key: str | None = None, base_url: str | None = None, model: str | None = None) -> None:
        s = get_settings()
        self._client = _openai_client(base_url or s.openai_compatible_base_url,
                                      api_key or s.openai_compatible_api_key)
        self._model = model or s.embedding_model
        self._dim = s.embedding_dimensions
        self._batch = s.embedding_batch_size

    @_key_errors("openai")
    def _embed(self, texts: list[str]) -> list[list[float]]:
        resp = self._client.embeddings.create(model=self._model, input=texts, dimensions=self._dim)
        return [_normalize(d.embedding) for d in resp.data]

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        out: list[list[float]] = []
        for i in range(0, len(texts), self._batch):
            out.extend(self._embed(texts[i:i + self._batch]))
        return out

    def embed_query(self, text: str) -> list[float]:
        return self._embed([text])[0]


# ------------------------------------------------------------------------------------- Hugging Face
class HuggingFaceEmbedder:
    """Embeddings from the Hugging Face Inference API (used with Groq, which has no embeddings API)."""

    def __init__(self, token: str, model: str | None = None) -> None:
        s = get_settings()
        if not token:
            raise ProviderError("A Hugging Face token is required")
        self._model = model or s.hf_embedding_model
        self._url = s.hf_inference_url.format(model=self._model)
        self._headers = {"Authorization": f"Bearer {token}"}
        self._dim = s.embedding_dimensions
        self._batch = min(s.embedding_batch_size, 32)
        self._timeout = s.llm_timeout_seconds

    @_key_errors("huggingface")
    @_retry
    def _embed(self, texts: list[str]) -> list[list[float]]:
        resp = httpx.post(self._url, headers=self._headers, json={"inputs": texts, "normalize": True},
                          timeout=self._timeout)
        resp.raise_for_status()
        vectors = resp.json()
        if not isinstance(vectors, list) or len(vectors) != len(texts):
            raise ProviderError("Unexpected response from Hugging Face embeddings")
        out = []
        for v in vectors:
            if v and isinstance(v[0], list):  # token-level output: mean-pool into one vector
                v = [sum(col) / len(v) for col in zip(*v, strict=True)]
            if len(v) != self._dim:
                raise ProviderError(f"Embedding model returned {len(v)} dimensions; {self._dim} are required")
            out.append(_normalize([float(x) for x in v]))
        return out

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        out: list[list[float]] = []
        for i in range(0, len(texts), self._batch):
            out.extend(self._embed(texts[i:i + self._batch]))
        return out

    def embed_query(self, text: str) -> list[float]:
        return self._embed([text])[0]


# ----------------------------------------------------------------------------------------------- Fake
_WORD = re.compile(r"[a-z0-9]+")


class FakeEmbedder:
    """Hashed bag-of-words vectors: offline, deterministic, and good enough for lexical-overlap tests."""

    def __init__(self) -> None:
        self._dim = get_settings().embedding_dimensions

    def _vec(self, text: str) -> list[float]:
        vec = [0.0] * self._dim
        for word in _WORD.findall(text.lower()):
            idx = int(hashlib.md5(word.encode(), usedforsecurity=False).hexdigest(), 16) % self._dim
            vec[idx] += 1.0
        if not any(vec):
            vec[0] = 1.0
        return _normalize(vec)

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        return [self._vec(t) for t in texts]

    def embed_query(self, text: str) -> list[float]:
        return self._vec(text)


class FakeChat:
    name = "fake-model"

    def complete(self, system: str, messages: list[ChatMessage], *, json_mode: bool = False,
                 fast: bool = False) -> str:
        last = messages[-1]["content"] if messages else ""
        if json_mode:
            return json.dumps({"title": "Offline analysis", "summary": "Generated by the fake provider.",
                               "key_points": ["Fake provider output"], "overview": "Fake comparison.",
                               "similarities": [], "differences": [], "conclusion": "n/a"})
        if "STANDALONE QUESTION" in system:
            return last.split("Follow-up question:")[-1].strip()
        match = re.search(r"\[S1\][^\n]*\n(.+)", last)
        if match:
            return f"According to the documents: {match.group(1).strip()[:200]} [S1]"
        return "I could not find this in your documents."

    def stream(self, system: str, messages: list[ChatMessage]) -> Iterator[str]:
        text = self.complete(system, messages)
        for i in range(0, len(text), 16):
            yield text[i:i + 16]


# ---------------------------------------------------------------------------------------- Platform mode
@lru_cache
def get_chat_model() -> ChatModel:
    provider = get_settings().llm_provider
    if provider == "gemini":
        return GeminiChat()
    if provider == "openai_compatible":
        return OpenAICompatibleChat()
    return FakeChat()


@lru_cache
def get_embedder() -> Embedder:
    provider = get_settings().embedding_provider
    if provider == "gemini":
        return GeminiEmbedder()
    if provider == "openai_compatible":
        return OpenAICompatibleEmbedder()
    return FakeEmbedder()


# ------------------------------------------------------------------------------------- Per-user models
def _platform_allowed() -> None:
    # In user mode a missing key must never fall back to the server's own provider settings.
    if get_settings().ai_keys_mode == "user":
        raise AIKeyRequired("Add your AI provider and API key in Profile → AI provider & key.")


def chat_model_for(keys: AIKeys | None) -> ChatModel:
    """The chat model for this request/job: the user's provider and key, or the platform's in platform mode."""
    if keys is None:
        _platform_allowed()
        return get_chat_model()
    s = get_settings()
    if keys.provider == "gemini":
        return GeminiChat(keys.api_key, s.gemini_chat_model, s.gemini_fast_model)
    if keys.provider == "openai":
        return OpenAICompatibleChat(keys.api_key, s.openai_base_url, s.openai_chat_model, s.openai_fast_model,
                                    vendor="openai")
    return OpenAICompatibleChat(keys.api_key, s.groq_base_url, s.groq_chat_model, s.groq_fast_model, vendor="groq")


def embedder_for(keys: AIKeys | None) -> Embedder:
    if keys is None:
        _platform_allowed()
        return get_embedder()
    s = get_settings()
    if keys.provider == "gemini":
        return GeminiEmbedder(keys.api_key, s.gemini_embedding_model)
    if keys.provider == "openai":
        return OpenAICompatibleEmbedder(keys.api_key, s.openai_base_url, s.openai_embedding_model)
    return HuggingFaceEmbedder(keys.hf_token or "", s.hf_embedding_model)


def validate(keys: AIKeys) -> None:
    """One small test call per key so a wrong key is caught when it's added. Raises AIKeyRejected/ProviderError."""
    if keys.provider == "groq":
        # Groq: list models (free). Hugging Face: embed one word.
        chat = chat_model_for(keys)
        _key_errors("groq")(chat._client.models.list)()  # type: ignore[attr-defined]
    embedder_for(keys).embed_query("ping")
