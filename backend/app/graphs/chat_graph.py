"""Ask AI as a LangGraph workflow (corrective RAG).

    START -> rewrite -> retrieve -> grade --(useful sources)--> generate -> verify -> END
                           ^          |
                           |          +--(none, first try)--> refine --+
                           +-------------------------------------------+
                                      +--(none, after retry)--> no_evidence -> END

rewrite      turns a follow-up into a standalone question (fast model; only when there is history)
retrieve     hybrid search (vectors + full text) over the user's documents in scope
grade        the fast model keeps only the sources that help answer the question
refine       nothing useful: rephrase the search once and try again
generate     the main model answers from the graded sources with [S#] citations (streams token by token)
verify       drops citation markers that don't point to a provided source; grounded = cites at least one
no_evidence  says plainly that the documents don't cover it, without calling the main model

Callers stream with stream_mode ["custom", "messages", "updates"]: custom = step/sources events,
messages = answer tokens (node "generate"), updates = node results.
"""

from __future__ import annotations

import logging
import re
import uuid
from dataclasses import dataclass
from typing import Literal, TypedDict

from langgraph.config import get_stream_writer
from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime

from app.db.session import session_scope
from app.llm import prompts
from app.llm.keys import AIKeyRejected, AIKeyRequired, AIKeys
from app.llm.output import parse_json
from app.llm.providers import ChatMessage, ChatModels
from app.rag.retrieval import Retrieved, search

log = logging.getLogger(__name__)
NO_EVIDENCE = ("I couldn't find anything about this in your documents. Try rephrasing the question, "
               "or upload a document that covers it.")
MAX_SEARCHES = 2  # the first search plus one refined retry
GRADE_SNIPPET_CHARS = 1200
_CITE = re.compile(r"\[S(\d+)\]")
_KEY_ERRORS = (AIKeyRequired, AIKeyRejected)


@dataclass
class ChatContext:
    """Per-run dependencies (LangGraph runtime context). Never stored: graphs have no checkpointer."""

    models: ChatModels
    keys: AIKeys | None
    owner_id: str


class ChatState(TypedDict, total=False):
    question: str
    history: list[ChatMessage]
    scope: list[uuid.UUID] | None  # documents to search; None = all ready workspace documents
    top_k: int | None
    system: str  # answer prompt, with the user's own instructions
    search_query: str
    searches: int
    sources: list[Retrieved]
    answer: str
    citations: list[dict]
    citations_by_id: dict[str, dict]
    grounded: bool


# ------------------------------------------------------------------------------------------------- helpers
def format_sources(sources: list[Retrieved], max_chars: int | None = None) -> str:
    blocks = [f"[S{i}] {s.filename}, page {s.page}\n{s.content[:max_chars] if max_chars else s.content}"
              for i, s in enumerate(sources, start=1)]
    return "SOURCES:\n\n" + "\n\n".join(blocks)


def citation_map(sources: list[Retrieved]) -> dict[str, dict]:
    return {f"S{i}": {"id": f"S{i}", "document_id": str(s.document_id), "filename": s.filename,
                      "page": s.page, "snippet": s.content[:300]}
            for i, s in enumerate(sources, start=1)}


def finalize_citations(answer: str, citations_by_id: dict[str, dict]) -> tuple[str, list[dict]]:
    """Drop citation markers that don't refer to a provided source; return citations in order of use."""
    used: list[str] = []

    def keep(match: re.Match) -> str:
        cid = f"S{match.group(1)}"
        if cid in citations_by_id:
            if cid not in used:
                used.append(cid)
            return match.group(0)
        return ""

    cleaned = _CITE.sub(keep, answer).strip()
    return cleaned, [citations_by_id[c] for c in used]


def _step(name: str, **data) -> None:
    """A progress event for streaming callers (ignored by invoke)."""
    get_stream_writer()({"step": name, **data})


# --------------------------------------------------------------------------------------------------- nodes
def rewrite(state: ChatState, runtime: Runtime[ChatContext]) -> dict:
    question, history = state["question"], state.get("history") or []
    if not history:
        return {"search_query": question, "searches": 0}
    _step("rewriting")
    transcript = "\n".join(f"{m['role']}: {m['content'][:1000]}" for m in history)
    try:
        query = runtime.context.models.ask(
            "fast", prompts.REWRITE_SYSTEM, f"Conversation:\n{transcript}\n\nFollow-up question: {question}").strip()
    except _KEY_ERRORS:
        raise
    except Exception:
        log.warning("query rewrite failed; using original question", exc_info=True)
        query = ""
    return {"search_query": query or question, "searches": 0}


def retrieve(state: ChatState, runtime: Runtime[ChatContext]) -> dict:
    _step("searching", query=state["search_query"])
    with session_scope() as db:  # short-lived: no database connection is held while the model writes
        sources = search(db, runtime.context.owner_id, state["search_query"], document_ids=state.get("scope"),
                         top_k=state.get("top_k"), keys=runtime.context.keys)
    return {"sources": sources, "searches": state.get("searches", 0) + 1}


def grade(state: ChatState, runtime: Runtime[ChatContext]) -> dict:
    sources = state.get("sources") or []
    if not sources:
        return {"sources": []}
    _step("grading", found=len(sources))
    try:
        raw = runtime.context.models.ask(
            "fast", prompts.GRADE_SYSTEM,
            f"QUESTION: {state['question']}\n\n{format_sources(sources, GRADE_SNIPPET_CHARS)}")
        picked = {int(n) for n in parse_json(raw).get("relevant", []) if str(n).isdigit()}
    except _KEY_ERRORS:
        raise
    except Exception:  # grading is a filter, not a gate: if it fails, keep what the search found
        log.warning("source grading failed; keeping all sources", exc_info=True)
        return {"sources": sources}
    return {"sources": [s for i, s in enumerate(sources, start=1) if i in picked]}


def route_after_grade(state: ChatState) -> Literal["generate", "refine", "no_evidence"]:
    if state.get("sources"):
        return "generate"
    return "refine" if state.get("searches", 0) < MAX_SEARCHES else "no_evidence"


def refine(state: ChatState, runtime: Runtime[ChatContext]) -> dict:
    _step("refining")
    try:
        query = runtime.context.models.ask("fast", prompts.REFINE_SYSTEM, f"QUESTION: {state['question']}").strip()
    except _KEY_ERRORS:
        raise
    except Exception:
        log.warning("search refinement failed; retrying with the original question", exc_info=True)
        query = ""
    return {"search_query": query or state["question"]}


def generate(state: ChatState, runtime: Runtime[ChatContext]) -> dict:
    sources = state["sources"]
    citations = citation_map(sources)
    _step("answering", sources=list(citations.values()))
    prompt = f"{format_sources(sources)}\n\nQUESTION: {state['question']}"
    raw = runtime.context.models.ask("main", state["system"], prompt, state.get("history") or [])
    return {"answer": raw, "citations_by_id": citations}


def verify(state: ChatState) -> dict:
    cleaned, citations = finalize_citations(state.get("answer", ""), state.get("citations_by_id") or {})
    return {"answer": cleaned, "citations": citations, "grounded": bool(citations)}


def no_evidence(state: ChatState) -> dict:
    _step("answering", sources=[])
    return {"answer": NO_EVIDENCE, "citations": [], "citations_by_id": {}, "grounded": False}


def build() -> StateGraph:
    graph = StateGraph(ChatState, context_schema=ChatContext)
    graph.add_node("rewrite", rewrite)
    graph.add_node("retrieve", retrieve)
    graph.add_node("grade", grade)
    graph.add_node("refine", refine)
    graph.add_node("generate", generate)
    graph.add_node("verify", verify)
    graph.add_node("no_evidence", no_evidence)
    graph.add_edge(START, "rewrite")
    graph.add_edge("rewrite", "retrieve")
    graph.add_edge("retrieve", "grade")
    graph.add_conditional_edges("grade", route_after_grade, ["generate", "refine", "no_evidence"])
    graph.add_edge("refine", "retrieve")
    graph.add_edge("generate", "verify")
    graph.add_edge("verify", END)
    graph.add_edge("no_evidence", END)
    return graph


CHAT_GRAPH = build().compile()
