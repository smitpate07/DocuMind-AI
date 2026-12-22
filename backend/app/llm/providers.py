"""AI models, built with LangChain so the rest of the code never imports a vendor SDK.

Models are built per request / per job from the user's own key (bring-your-own-key, see app/llm/keys.py) and
are never cached, so a key lives in memory only while it is being used.

  chat        LangChain chat models: ChatGoogleGenerativeAI (Gemini) or ChatOpenAI (OpenAI and compatible APIs)
  embeddings  LangChain `Embeddings` implementations, 768-dimensional, unit length (the database column size)

  user keys      gemini  -> Gemini chat + Gemini embeddings
                 openai  -> OpenAI chat + OpenAI embeddings
  platform mode  the server's own LLM_PROVIDER / EMBEDDING_PROVIDER settings (gemini, openai_compatible, fake)

The LangGraph workflows that use these models live in app/graphs/.
"""

from __future__ import annotations

import functools
import hashlib
import inspect
import json
import logging
import math
import re
from collections.abc import Iterator, Sequence
from dataclasses import dataclass
from functools import lru_cache
from typing import Any, Literal

import httpx
from langchain_core.callbacks import CallbackManagerForLLMRun
from langchain_core.embeddings import Embeddings
from langchain_core.language_models import BaseChatModel
from langchain_core.messages import AIMessage, AIMessageChunk, BaseMessage, HumanMessage, SystemMessage
from langchain_core.outputs import ChatGeneration, ChatGenerationChunk, ChatResult
from langchain_core.runnables import Runnable
from tenacity import retry, retry_if_exception, stop_after_attempt, wait_exponential_jitter

from app.core.config import get_settings
from app.llm.keys import AIKeyRejected, AIKeyRequired, AIKeys

log = logging.getLogger(__name__)
ChatMessage = dict[str, str]  # {"role": "user" | "assistant", "content": str}
Embedder = Embeddings
Role = Literal["main", "fast", "json"]
_RETRYABLE = {408, 409, 429, 500, 502, 503, 504}
_AUTH_FAILED = {401, 403}
_BAD_KEY_TEXT = ("api key not valid", "invalid api key", "incorrect api key", "api_key_invalid")
PROVIDER_NAMES = {"gemini": "Gemini", "openai": "OpenAI"}


class ProviderError(RuntimeError):
    """A model call failed after retries. Message is safe to show to users."""


# ------------------------------------------------------------------------------------------ errors and retries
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


def _chain(exc: BaseException) -> Iterator[BaseException]:
    """The exception and its causes: LangChain wraps vendor errors (e.g. ChatGoogleGenerativeAIError)."""
    seen: set[int] = set()
    current: BaseException | None = exc
    while current is not None and id(current) not in seen:
        seen.add(id(current))
        yield current
        current = current.__cause__ or current.__context__


def _is_key_failure(exc: BaseException) -> bool:
    for err in _chain(exc):
        code = _status(err)
        if code in _AUTH_FAILED:
            return True
        text = str(err).lower()
        # Gemini reports an invalid key as 400 INVALID_ARGUMENT "API key not valid".
        if code == 400 and ("api key" in text or "api_key" in text):
            return True
        if code is None and any(marker in text for marker in _BAD_KEY_TEXT):
            return True
    return False


def _rejected(vendor: str) -> AIKeyRejected:
    return AIKeyRejected(f"{PROVIDER_NAMES.get(vendor, vendor)} rejected the API key. "
                         "Check it in Profile → AI provider & key.")


def _key_errors(vendor: str):
    """Turn 'bad key' responses (401/403) into AIKeyRejected with a clear, key-free message.
    Works for plain functions and for streaming (generator) functions, where errors surface while iterating."""
    def wrap(fn):
        if inspect.isgeneratorfunction(fn):
            @functools.wraps(fn)
            def gen(*args, **kwargs):
                try:
                    yield from fn(*args, **kwargs)
                except Exception as exc:
                    if _is_key_failure(exc):
                        raise _rejected(vendor) from None
                    raise
            return gen

        @functools.wraps(fn)
        def inner(*args, **kwargs):
            try:
                return fn(*args, **kwargs)
            except Exception as exc:
                if _is_key_failure(exc):
                    raise _rejected(vendor) from None
                raise
        return inner
    return wrap


def _normalize(vec: list[float]) -> list[float]:
    norm = math.sqrt(sum(v * v for v in vec)) or 1.0
    return [v / norm for v in vec]


# ------------------------------------------------------------------------------------------------ chat models
def to_messages(system: str, user: str, history: Sequence[ChatMessage] = ()) -> list[BaseMessage]:
    out: list[BaseMessage] = [SystemMessage(system)]
    for m in history:
        out.append(AIMessage(m["content"]) if m["role"] == "assistant" else HumanMessage(m["content"]))
    out.append(HumanMessage(user))
    return out


@dataclass(frozen=True)
class ChatModels:
    """The LangChain chat models for one request or job, all from the same provider and key.

    main  answers and analyses (streams token by token inside the Ask AI graph)
    fast  short helper calls: rewriting a follow-up question, grading sources, refining a search
    json  the main model in JSON output mode, for structured analyses and comparisons
    """

    name: str  # model id, recorded on reviews
    vendor: str
    main: BaseChatModel
    fast: BaseChatModel
    json: Runnable

    def ask(self, role: Role, system: str, user: str, history: Sequence[ChatMessage] = ()) -> str:
        """One model call; returns the reply text. A refused key becomes AIKeyRejected (no key in the message)."""
        model = {"main": self.main, "fast": self.fast, "json": self.json}[role]
        try:
            reply = model.invoke(to_messages(system, user, history))
        except Exception as exc:
            if _is_key_failure(exc):
                raise _rejected(self.vendor) from None
            raise
        return reply.text if isinstance(reply, BaseMessage) else str(reply)


def _gemini_models(api_key: str | None, model: str, fast_model: str | None) -> ChatModels:
    from langchain_google_genai import ChatGoogleGenerativeAI

    if not api_key:
        raise ProviderError("GEMINI_API_KEY is not configured")
    s = get_settings()
    # No temperature: current Gemini models use fixed sampling defaults and LangChain warns that it is ignored.
    common: dict[str, Any] = {"api_key": api_key, "timeout": s.llm_timeout_seconds, "max_retries": 3}
    return ChatModels(
        name=model, vendor="gemini",
        main=ChatGoogleGenerativeAI(model=model, **common),
        fast=ChatGoogleGenerativeAI(model=fast_model or model, **common),
        json=ChatGoogleGenerativeAI(model=model, response_mime_type="application/json", **common),
    )


def _openai_models(api_key: str | None, base_url: str, model: str, fast_model: str | None,
                   vendor: str = "openai") -> ChatModels:
    from langchain_openai import ChatOpenAI

    if not api_key:
        raise ProviderError("No API key is configured for this provider")
    s = get_settings()
    common: dict[str, Any] = {"api_key": api_key, "base_url": base_url, "temperature": s.llm_temperature,
                              "timeout": s.llm_timeout_seconds, "max_retries": 3}
    main = ChatOpenAI(model=model, **common)
    return ChatModels(
        name=model, vendor=vendor, main=main,
        fast=ChatOpenAI(model=fast_model or model, **common),
        json=main.bind(response_format={"type": "json_object"}),
    )


# ------------------------------------------------------------------------------------------------ embeddings
class GeminiEmbedder(Embeddings):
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


class OpenAICompatibleEmbedder(Embeddings):
    def __init__(self, api_key: str | None = None, base_url: str | None = None, model: str | None = None) -> None:
        from openai import OpenAI

        s = get_settings()
        api_key = api_key or s.openai_compatible_api_key
        if not api_key:
            raise ProviderError("No API key is configured for this provider")
        self._client = OpenAI(base_url=base_url or s.openai_compatible_base_url, api_key=api_key,
                              timeout=s.llm_timeout_seconds, max_retries=3)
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


# ------------------------------------------------------------------------------------------- fake (offline)
_WORD = re.compile(r"[a-z0-9]+")
_SOURCE_ID = re.compile(r"\[S(\d+)\]")


class FakeEmbedder(Embeddings):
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


def fake_reply(system: str, user: str, json_mode: bool = False) -> str:
    """Deterministic answers for tests and offline runs, keyed on the prompt in use."""
    if "RELEVANCE GRADER" in system:  # every source is relevant
        return json.dumps({"relevant": sorted({int(n) for n in _SOURCE_ID.findall(user)})})
    if json_mode:
        return json.dumps({"title": "Offline analysis", "summary": "Generated by the fake provider.",
                           "key_points": ["Fake provider output"], "overview": "Fake comparison.",
                           "similarities": [], "differences": [], "conclusion": "n/a"})
    if "STANDALONE QUESTION" in system:
        return user.split("Follow-up question:")[-1].strip()
    if "SEARCH QUERY" in system:
        return user.split("QUESTION:")[-1].strip()
    match = re.search(r"\[S1\][^\n]*\n(.+)", user)
    if match:
        return f"According to the documents: {match.group(1).strip()[:200]} [S1]"
    return "I could not find this in your documents."


class FakeChatModel(BaseChatModel):
    """A LangChain chat model with canned answers (no network). Streams in small pieces like a real model."""

    json_mode: bool = False

    @property
    def _llm_type(self) -> str:
        return "documind-fake"

    def _reply(self, messages: list[BaseMessage]) -> str:
        system = next((m.text for m in messages if isinstance(m, SystemMessage)), "")
        user = messages[-1].text if messages else ""
        return fake_reply(system, user, self.json_mode)

    def _generate(self, messages: list[BaseMessage], stop: list[str] | None = None,
                  run_manager: CallbackManagerForLLMRun | None = None, **kwargs: Any) -> ChatResult:
        return ChatResult(generations=[ChatGeneration(message=AIMessage(self._reply(messages)))])

    def _stream(self, messages: list[BaseMessage], stop: list[str] | None = None,
                run_manager: CallbackManagerForLLMRun | None = None, **kwargs: Any) -> Iterator[ChatGenerationChunk]:
        text = self._reply(messages)
        for i in range(0, len(text), 16):
            chunk = ChatGenerationChunk(message=AIMessageChunk(content=text[i:i + 16]))
            if run_manager:
                run_manager.on_llm_new_token(chunk.text, chunk=chunk)
            yield chunk


def fake_models() -> ChatModels:
    return ChatModels(name="fake-model", vendor="fake", main=FakeChatModel(), fast=FakeChatModel(),
                      json=FakeChatModel(json_mode=True))


# ---------------------------------------------------------------------------------------------- platform mode
@lru_cache
def get_chat_models() -> ChatModels:
    s = get_settings()
    if s.llm_provider == "gemini":
        return _gemini_models(s.gemini_api_key, s.llm_model, s.llm_fast_model)
    if s.llm_provider == "openai_compatible":
        return _openai_models(s.openai_compatible_api_key, s.openai_compatible_base_url, s.llm_model,
                              s.llm_fast_model, vendor="openai_compatible")
    return fake_models()


@lru_cache
def get_embedder() -> Embeddings:
    provider = get_settings().embedding_provider
    if provider == "gemini":
        return GeminiEmbedder()
    if provider == "openai_compatible":
        return OpenAICompatibleEmbedder()
    return FakeEmbedder()


# ------------------------------------------------------------------------------------------- per-user models
def _platform_allowed() -> None:
    # In user mode a missing key must never fall back to the server's own provider settings.
    if get_settings().ai_keys_mode == "user":
        raise AIKeyRequired("Add your AI provider and API key in Profile → AI provider & key.")


def chat_models_for(keys: AIKeys | None) -> ChatModels:
    """The chat models for this request/job: the user's provider and key, or the platform's in platform mode."""
    if keys is None:
        _platform_allowed()
        return get_chat_models()
    s = get_settings()
    if keys.provider == "gemini":
        return _gemini_models(keys.api_key, s.gemini_chat_model, s.gemini_fast_model)
    return _openai_models(keys.api_key, s.openai_base_url, s.openai_chat_model, s.openai_fast_model)


def embedder_for(keys: AIKeys | None) -> Embeddings:
    if keys is None:
        _platform_allowed()
        return get_embedder()
    s = get_settings()
    if keys.provider == "gemini":
        return GeminiEmbedder(keys.api_key, s.gemini_embedding_model)
    return OpenAICompatibleEmbedder(keys.api_key, s.openai_base_url, s.openai_embedding_model)


def validate(keys: AIKeys) -> None:
    """One small test call per key so a wrong key is caught when it's added. Raises AIKeyRejected/ProviderError.
    Embedding one word checks the key against the same provider that indexes and answers."""
    embedder_for(keys).embed_query("ping")
