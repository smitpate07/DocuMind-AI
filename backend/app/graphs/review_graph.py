"""Analyze and Compare as one LangGraph workflow (map-reduce with Send, then a checked structured draft).

    START --(Send per page group, in parallel)--> condense --> assemble --> draft --> check --(ok)--> END
                                                                              ^         |
                                                                              +-(retry)-+--(gave up)--> END

condense  map step: documents that fit their share of the context pass through unchanged; longer ones are
          split into page groups and each group becomes dense notes (fast to run: groups go in parallel)
assemble  joins each document's pieces in page order, within its budget
draft     the main model in JSON mode writes the analysis (1 document) or comparison (2-5 documents)
check     the reply must be a JSON object; one retry, then the job fails with a clear message

The caller loads the documents, the user's instructions and any revision request, and saves the result.
"""

from __future__ import annotations

import logging
import operator
from dataclasses import dataclass
from typing import Annotated, Literal, TypedDict

from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime
from langgraph.types import Send

from app.core.config import get_settings
from app.llm import prompts
from app.llm.output import parse_json
from app.llm.providers import ChatModels
from app.rag.parsing import Page

log = logging.getLogger(__name__)
MAX_DRAFTS = 2
UNREADABLE = "The AI model returned an unreadable result. Please try again."


@dataclass
class ReviewContext:
    """Per-run dependencies (LangGraph runtime context). Never stored: graphs have no checkpointer."""

    models: ChatModels


class ReviewDocument(TypedDict):
    label: str  # D1, D2, ...
    filename: str
    pages: list[Page]


class Piece(TypedDict):
    doc: int  # index into documents
    order: int  # position within the document
    text: str


class ReviewState(TypedDict, total=False):
    kind: Literal["analysis", "compare"]
    documents: list[ReviewDocument]
    system: str  # built-in prompt + the user's own instructions
    focus: str | None
    revision: str  # previous result and reviewer notes, when this is a revision
    pieces: Annotated[list[Piece], operator.add]  # written in parallel by condense
    texts: list[str]  # one condensed text per document
    attempts: int
    content: dict
    error: str


class CondenseTask(TypedDict):
    doc: int
    order: int
    pages: list[Page]
    summarize: bool
    focus: str | None


def pages_text(pages: list[Page]) -> str:
    return "\n\n".join(f"[Page {p.number}]\n{p.text}" for p in pages)


def _focus_line(label: str, focus: str | None) -> str:
    return f"\n\n{label}: {focus}" if focus else ""


def _budget(state: ReviewState) -> int:
    return get_settings().analysis_max_context_chars // max(1, len(state["documents"]))


def _page_groups(pages: list[Page]) -> list[list[Page]]:
    limit = get_settings().analysis_map_group_chars
    groups: list[list[Page]] = []
    current: list[Page] = []
    size = 0
    for page in pages:
        if current and size + len(page.text) > limit:
            groups.append(current)
            current, size = [], 0
        current.append(page)
        size += len(page.text)
    if current:
        groups.append(current)
    return groups


# --------------------------------------------------------------------------------------------------- nodes
def fan_out(state: ReviewState) -> list[Send]:
    """One condense task per document that fits, or per page group of a document that doesn't."""
    budget = _budget(state)
    sends: list[Send] = []
    for i, doc in enumerate(state["documents"]):
        if len(pages_text(doc["pages"])) <= budget:
            sends.append(Send("condense", CondenseTask(doc=i, order=0, pages=doc["pages"], summarize=False,
                                                       focus=state.get("focus"))))
            continue
        for order, group in enumerate(_page_groups(doc["pages"])):
            sends.append(Send("condense", CondenseTask(doc=i, order=order, pages=group, summarize=True,
                                                       focus=state.get("focus"))))
    return sends


def condense(task: CondenseTask, runtime: Runtime[ReviewContext]) -> dict:
    text = pages_text(task["pages"])
    if task["summarize"]:
        text = runtime.context.models.ask("main", prompts.ANALYSIS_MAP_SYSTEM,
                                          text + _focus_line("KEEP DETAIL ON", task["focus"]))
    return {"pieces": [Piece(doc=task["doc"], order=task["order"], text=text)]}


def assemble(state: ReviewState) -> dict:
    budget = _budget(state)
    texts = []
    for i in range(len(state["documents"])):
        parts = sorted((p for p in state.get("pieces", []) if p["doc"] == i), key=lambda p: p["order"])
        texts.append("\n\n".join(p["text"] for p in parts)[:budget])
    return {"texts": texts, "attempts": 0}


def _draft_input(state: ReviewState) -> str:
    docs, texts = state["documents"], state["texts"]
    if state["kind"] == "analysis":
        body = f"DOCUMENT: {docs[0]['filename']}\n\n{texts[0]}" + _focus_line("ANALYSIS FOCUS", state.get("focus"))
    else:
        body = ("\n\n".join(f"=== {d['label']}: {d['filename']} ===\n{t}" for d, t in zip(docs, texts, strict=True))
                + _focus_line("COMPARISON FOCUS", state.get("focus")))
    return body + state.get("revision", "")


def draft(state: ReviewState, runtime: Runtime[ReviewContext]) -> dict:
    attempts = state.get("attempts", 0) + 1
    raw = runtime.context.models.ask("json", state["system"], _draft_input(state))
    try:
        return {"content": parse_json(raw), "attempts": attempts, "error": ""}
    except ValueError as exc:
        log.warning("unreadable %s draft (attempt %d): %s", state["kind"], attempts, exc)
        return {"attempts": attempts, "error": UNREADABLE}


def check(state: ReviewState) -> Literal["draft", "__end__"]:
    if state.get("error") and state.get("attempts", 0) < MAX_DRAFTS:
        return "draft"
    return END


def build() -> StateGraph:
    graph = StateGraph(ReviewState, context_schema=ReviewContext)
    graph.add_node("condense", condense)
    graph.add_node("assemble", assemble)
    graph.add_node("draft", draft)
    graph.add_conditional_edges(START, fan_out, ["condense"])
    graph.add_edge("condense", "assemble")
    graph.add_conditional_edges("draft", check, ["draft", END])
    graph.add_edge("assemble", "draft")
    return graph


REVIEW_GRAPH = build().compile()
