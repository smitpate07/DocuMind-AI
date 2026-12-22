"""The LangGraph workflows on their own: fake models, stubbed search, no database or network."""

import contextlib
import uuid

import pytest

import app.graphs.chat_graph as chat_graph
from app.core.config import get_settings
from app.graphs.review_graph import REVIEW_GRAPH, UNREADABLE, ReviewContext
from app.llm.keys import AIKeyRejected
from app.llm.providers import FakeChatModel, fake_models
from app.rag.parsing import Page
from app.rag.retrieval import Retrieved

QUESTION = {"question": "What is the payment term?", "history": [], "scope": None, "top_k": 5, "system": "CHAT"}


def _source(text="The payment term is 45 days.", filename="contract.txt"):
    return Retrieved(chunk_id=uuid.uuid4(), document_id=uuid.uuid4(), filename=filename, page=1, content=text,
                     score=0.9)


@pytest.fixture
def searches(monkeypatch):
    """Stub the hybrid search; returns the list of queries searched. Queries containing 'nothing' find nothing."""
    queries: list[str] = []

    def fake_search(db, owner_id, query, document_ids=None, top_k=None, keys=None):
        queries.append(query)
        return [] if "nothing" in query else [_source(), _source("Unrelated travel policy.", "policy.txt")]

    monkeypatch.setattr(chat_graph, "search", fake_search)
    monkeypatch.setattr(chat_graph, "session_scope", contextlib.nullcontext)
    return queries


def _ctx():
    return chat_graph.ChatContext(models=fake_models(), keys=None, owner_id="user-a")


def test_chat_graph_answers_with_verified_citations(searches):
    out = chat_graph.CHAT_GRAPH.invoke(QUESTION, context=_ctx())
    assert out["grounded"] and [c["id"] for c in out["citations"]] == ["S1"]
    assert "45 days" in out["answer"] and searches == [QUESTION["question"]]


def test_chat_graph_grader_drops_irrelevant_sources(searches, monkeypatch):
    original = FakeChatModel._reply

    def grader_keeps_first(self, messages):
        if "RELEVANCE GRADER" in messages[0].text:
            return '{"relevant": [1]}'
        return original(self, messages)

    monkeypatch.setattr(FakeChatModel, "_reply", grader_keeps_first)
    out = chat_graph.CHAT_GRAPH.invoke(QUESTION, context=_ctx())
    assert [c["filename"] for c in out["citations"]] == ["contract.txt"]
    assert set(out["citations_by_id"]) == {"S1"}  # the policy source never reached the answer prompt


def test_chat_graph_retries_search_once_then_says_no_evidence(searches):
    out = chat_graph.CHAT_GRAPH.invoke({**QUESTION, "question": "nothing about this"}, context=_ctx())
    assert out["answer"] == chat_graph.NO_EVIDENCE and not out["grounded"]
    assert len(searches) == chat_graph.MAX_SEARCHES


def test_chat_graph_streams_steps_then_answer_tokens(searches):
    steps, tokens, nodes = [], [], []
    for chunk in chat_graph.CHAT_GRAPH.stream(QUESTION, context=_ctx(),
                                              stream_mode=["custom", "messages", "updates"], version="v2"):
        if chunk["type"] == "custom":
            steps.append(chunk["data"]["step"])
        elif chunk["type"] == "messages":
            message, metadata = chunk["data"]
            if metadata["langgraph_node"] == "generate":
                tokens.append(message.text)
        else:
            nodes.extend(chunk["data"])
    assert steps == ["searching", "grading", "answering"]
    assert len([t for t in tokens if t]) > 1 and "45 days" in "".join(tokens)
    assert nodes == ["rewrite", "retrieve", "grade", "generate", "verify"]


def test_chat_graph_key_errors_are_not_swallowed(searches, monkeypatch):
    def rejected(self, messages):
        raise AIKeyRejected("Gemini rejected the API key.")

    monkeypatch.setattr(FakeChatModel, "_reply", rejected)
    with pytest.raises(AIKeyRejected):  # grading falls back on other errors, never on a bad key
        chat_graph.CHAT_GRAPH.invoke(QUESTION, context=_ctx())


def test_review_graph_condenses_long_documents_in_parallel(monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "analysis_max_context_chars", 2000)
    monkeypatch.setattr(s, "analysis_map_group_chars", 300)
    long_doc = [Page(number=i, text=f"Clause {i}. " + "word " * 60) for i in range(1, 8)]
    state = {"kind": "compare", "system": "COMPARE", "focus": "pricing", "revision": "",
             "documents": [{"label": "D1", "filename": "a.txt", "pages": [Page(number=1, text="short")]},
                           {"label": "D2", "filename": "b.txt", "pages": long_doc}]}
    nodes = []
    for chunk in REVIEW_GRAPH.stream(state, {"max_concurrency": 2}, context=ReviewContext(models=fake_models()),
                                     stream_mode="updates", version="v2"):
        nodes.extend(chunk["data"])
    assert nodes.count("condense") > 2 and nodes[-2:] == ["assemble", "draft"]


def test_review_graph_retries_unreadable_json_once(monkeypatch):
    original = FakeChatModel._reply
    monkeypatch.setattr(FakeChatModel, "_reply", lambda self, m: "not json" if self.json_mode else original(self, m))
    state = {"kind": "analysis", "system": "ANALYSIS", "focus": None, "revision": "",
             "documents": [{"label": "D1", "filename": "a.txt", "pages": [Page(number=1, text="short")]}]}
    out = REVIEW_GRAPH.invoke(state, context=ReviewContext(models=fake_models()))
    assert not out.get("content") and out["error"] == UNREADABLE and out["attempts"] == 2
