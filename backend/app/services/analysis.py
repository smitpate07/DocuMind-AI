"""Document analysis and multi-document comparison (worker side). Results become Reviews for human sign-off.

The AI work runs as the LangGraph workflow in app/graphs/review_graph.py; this module loads the documents,
the user's instructions and revision notes, reports progress on the job, and saves the result as a review.
"""

import json
import logging
import uuid

from sqlalchemy import select

from app.core.config import get_settings
from app.db.models import Document, Instruction, Job, Review
from app.db.session import session_scope
from app.graphs.review_graph import REVIEW_GRAPH, ReviewContext, ReviewDocument, ReviewState
from app.llm import prompts
from app.llm.keys import AIKeys
from app.llm.output import parse_json  # noqa: F401  (re-exported)
from app.llm.providers import chat_models_for
from app.rag.parsing import Page, parse
from app.storage import get_storage

log = logging.getLogger(__name__)
# Job progress after each graph step (the job starts at 10 and ends at 100).
_PROGRESS = {"condense": 30, "assemble": 60, "draft": 90}


class AnalysisError(RuntimeError):
    """Message is safe to show to users."""


def _load_pages(doc: Document) -> list[Page]:
    return parse(doc.ext, get_storage().get(doc.storage_key))


def _instruction(owner_id: str, workflow: str) -> str | None:
    with session_scope() as db:
        row = db.get(Instruction, {"owner_id": owner_id, "workflow": workflow})
        return row.text if row else None


def _revision_context(owner_id: str, revision_of: uuid.UUID | None) -> str:
    if not revision_of:
        return ""
    with session_scope() as db:
        prev = db.scalar(select(Review).where(Review.id == revision_of, Review.owner_id == owner_id))
        if prev is None:
            return ""
        return ("\n\nREVISION REQUEST: improve the previous result below according to the reviewer notes.\n"
                f"Reviewer notes: {prev.reviewer_notes or '(none)'}\n"
                f"Previous result: {json.dumps(prev.content)[:20000]}")


def _with_focus(content: dict, focus: str | None) -> dict:
    """Record the user's focus first, so the review, its revisions and the reports show what was asked."""
    content.pop("focus", None)
    return {"focus": focus, **content} if focus else content


def _owned_docs(owner_id: str, ids: list[uuid.UUID]) -> list[Document]:
    with session_scope() as db:
        docs = db.scalars(select(Document).where(Document.owner_id == owner_id, Document.id.in_(ids))).all()
        by_id = {d.id: d for d in docs}
    missing = [i for i in ids if i not in by_id or by_id[i].status != "ready"]
    if missing:
        raise AnalysisError("Some documents are missing, expired or not ready yet")
    return [by_id[i] for i in ids]


def _save_review(job: Job, kind: str, doc_ids: list[uuid.UUID], content: dict, fallback_title: str,
                 model_name: str) -> None:
    with session_scope() as db:
        review = Review(owner_id=job.owner_id, kind=kind, document_ids=doc_ids, status="pending",
                        title=str(content.get("title") or fallback_title)[:300], content=content,
                        revision_of=job.params.get("revision_of") and uuid.UUID(job.params["revision_of"]),
                        model=model_name)
        db.add(review)
        db.flush()
        row = db.get(Job, job.id)
        row.status, row.progress, row.review_id, row.error = "succeeded", 100, review.id, None


def _start(job_id: uuid.UUID) -> Job | None:
    with session_scope() as db:
        job = db.get(Job, job_id)
        if job is None:
            return None
        job.status, job.progress = "running", 10
        db.flush()
        db.expunge(job)
        return job


def _set_progress(job_id: uuid.UUID, progress: int) -> None:
    with session_scope() as db:
        row = db.get(Job, job_id)
        if row is not None and row.status == "running" and (row.progress or 0) < progress:
            row.progress = progress


def _run_graph(job: Job, state: ReviewState, keys: AIKeys | None) -> tuple[dict, str]:
    """Run the review graph, moving the job's progress bar as steps finish. Returns (content, model name)."""
    models = chat_models_for(keys)
    result: dict = {}
    config = {"max_concurrency": get_settings().analysis_max_concurrency}
    for chunk in REVIEW_GRAPH.stream(state, config, context=ReviewContext(models=models),
                                     stream_mode=["updates", "values"], version="v2"):
        if chunk["type"] == "updates":
            for node in chunk["data"]:
                if node in _PROGRESS:
                    _set_progress(job.id, _PROGRESS[node])
        else:
            result = chunk["data"]
    if not result.get("content"):
        raise AnalysisError(result.get("error") or "The analysis could not be completed. Please try again.")
    return result["content"], models.name


def run_analysis(job_id: uuid.UUID, keys: AIKeys | None = None) -> None:
    job = _start(job_id)
    if job is None:
        return
    doc_id = uuid.UUID(job.params["document_id"])
    doc = _owned_docs(job.owner_id, [doc_id])[0]
    focus = job.params.get("focus")
    state: ReviewState = {
        "kind": "analysis",
        "documents": [ReviewDocument(label="D1", filename=doc.filename, pages=_load_pages(doc))],
        "system": prompts.with_user_instructions(prompts.ANALYSIS_SYSTEM, _instruction(job.owner_id, "analysis")),
        "focus": focus,
        "revision": _revision_context(job.owner_id, job.params.get("revision_of")),
    }
    content, model_name = _run_graph(job, state, keys)
    content = _with_focus(content, focus)
    content.setdefault("source_documents", [{"label": "D1", "id": str(doc.id), "filename": doc.filename}])
    _save_review(job, "analysis", [doc.id], content, f"Analysis of {doc.filename}", model_name)


def run_compare(job_id: uuid.UUID, keys: AIKeys | None = None) -> None:
    job = _start(job_id)
    if job is None:
        return
    ids = [uuid.UUID(i) for i in job.params["document_ids"]]
    docs = _owned_docs(job.owner_id, ids)
    focus = job.params.get("focus")
    state: ReviewState = {
        "kind": "compare",
        "documents": [ReviewDocument(label=f"D{i}", filename=d.filename, pages=_load_pages(d))
                      for i, d in enumerate(docs, start=1)],
        "system": prompts.with_user_instructions(prompts.COMPARE_SYSTEM, _instruction(job.owner_id, "compare")),
        "focus": focus,
        "revision": _revision_context(job.owner_id, job.params.get("revision_of")),
    }
    content, model_name = _run_graph(job, state, keys)
    content = _with_focus(content, focus)
    content.setdefault("source_documents", [{"label": f"D{i}", "id": str(d.id), "filename": d.filename}
                                            for i, d in enumerate(docs, start=1)])
    _save_review(job, "compare", ids, content, "Comparison of " + ", ".join(d.filename for d in docs)[:250],
                 model_name)


def mark_failed(job_id: uuid.UUID, message: str) -> None:
    with session_scope() as db:
        job = db.get(Job, job_id)
        if job is not None:
            job.status, job.error = "failed", message
