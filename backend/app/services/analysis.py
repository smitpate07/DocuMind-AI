"""Document analysis and multi-document comparison (worker side). Results become Reviews for human sign-off."""

import json
import logging
import re
import uuid

from sqlalchemy import select

from app.core.config import get_settings
from app.db.models import Document, Instruction, Job, Review
from app.db.session import session_scope
from app.llm import prompts
from app.llm.keys import AIKeys
from app.llm.providers import ChatModel, chat_model_for
from app.rag.parsing import Page, parse
from app.storage import get_storage

log = logging.getLogger(__name__)
_FENCE = re.compile(r"^```(?:json)?\s*|\s*```$", re.MULTILINE)


class AnalysisError(RuntimeError):
    """Message is safe to show to users."""


def parse_json(raw: str) -> dict:
    text = _FENCE.sub("", raw.strip()).strip()
    start, end = text.find("{"), text.rfind("}")
    if start == -1 or end == -1:
        raise ValueError("no JSON object in model output")
    data = json.loads(text[start:end + 1])
    if not isinstance(data, dict):
        raise ValueError("model output is not a JSON object")
    return data


def _complete_json(model: ChatModel, system: str, content: str) -> dict:
    last: Exception | None = None
    for _ in range(2):
        try:
            return parse_json(model.complete(system, [{"role": "user", "content": content}], json_mode=True))
        except ValueError as exc:
            last = exc
    raise AnalysisError("The AI model returned an unreadable result. Please try again.") from last


def _pages_text(pages: list[Page]) -> str:
    return "\n\n".join(f"[Page {p.number}]\n{p.text}" for p in pages)


def _focus_line(label: str, focus: str | None) -> str:
    return f"\n\n{label}: {focus}" if focus else ""


def _condensed_text(model: ChatModel, pages: list[Page], budget: int, focus: str | None = None) -> str:
    """Full text if it fits the budget; otherwise map step: dense notes per group of pages
    (keeping detail relevant to the user's focus, if any)."""
    s = get_settings()
    full = _pages_text(pages)
    if len(full) <= budget:
        return full
    groups, current, size = [], [], 0
    for page in pages:
        if current and size + len(page.text) > s.analysis_map_group_chars:
            groups.append(current)
            current, size = [], 0
        current.append(page)
        size += len(page.text)
    if current:
        groups.append(current)
    notes = [model.complete(prompts.ANALYSIS_MAP_SYSTEM,
                            [{"role": "user", "content": _pages_text(g) + _focus_line("KEEP DETAIL ON", focus)}])
             for g in groups]
    return "\n\n".join(notes)[:budget]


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


def run_analysis(job_id: uuid.UUID, keys: AIKeys | None = None) -> None:
    job = _start(job_id)
    if job is None:
        return
    s = get_settings()
    doc_id = uuid.UUID(job.params["document_id"])
    doc = _owned_docs(job.owner_id, [doc_id])[0]
    model = chat_model_for(keys)
    focus = job.params.get("focus")
    text = _condensed_text(model, _load_pages(doc), s.analysis_max_context_chars, focus)
    system = prompts.with_user_instructions(prompts.ANALYSIS_SYSTEM, _instruction(job.owner_id, "analysis"))
    content = _complete_json(model, system, f"DOCUMENT: {doc.filename}\n\n{text}"
                                     f"{_focus_line('ANALYSIS FOCUS', focus)}"
                                     f"{_revision_context(job.owner_id, job.params.get('revision_of'))}")
    content = _with_focus(content, focus)
    content.setdefault("source_documents", [{"label": "D1", "id": str(doc.id), "filename": doc.filename}])
    _save_review(job, "analysis", [doc.id], content, f"Analysis of {doc.filename}", model.name)


def run_compare(job_id: uuid.UUID, keys: AIKeys | None = None) -> None:
    job = _start(job_id)
    if job is None:
        return
    s = get_settings()
    ids = [uuid.UUID(i) for i in job.params["document_ids"]]
    docs = _owned_docs(job.owner_id, ids)
    budget = s.analysis_max_context_chars // len(docs)
    model = chat_model_for(keys)
    focus = job.params.get("focus")
    sections = [f"=== D{i}: {d.filename} ===\n{_condensed_text(model, _load_pages(d), budget, focus)}"
                for i, d in enumerate(docs, start=1)]
    system = prompts.with_user_instructions(prompts.COMPARE_SYSTEM, _instruction(job.owner_id, "compare"))
    content = _complete_json(model, system, ("\n\n".join(sections)
                                      + _focus_line("COMPARISON FOCUS", focus)
                                      + _revision_context(job.owner_id, job.params.get("revision_of"))))
    content = _with_focus(content, focus)
    content.setdefault("source_documents", [{"label": f"D{i}", "id": str(d.id), "filename": d.filename}
                                            for i, d in enumerate(docs, start=1)])
    _save_review(job, "compare", ids, content, "Comparison of " + ", ".join(d.filename for d in docs)[:250],
                 model.name)


def mark_failed(job_id: uuid.UUID, message: str) -> None:
    with session_scope() as db:
        job = db.get(Job, job_id)
        if job is not None:
            job.status, job.error = "failed", message
