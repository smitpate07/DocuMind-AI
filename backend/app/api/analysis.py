"""Start an analysis or a comparison (runs as a background job)."""

import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import ai_keys, enqueue, owned_or_404
from app.core import ratelimit
from app.core.config import Settings, get_settings
from app.core.security import CurrentUser, get_current_user
from app.db.models import Document, Job, Review
from app.db.session import get_db
from app.llm.keys import AIKeys
from app.schemas import (
    AnalyzeRequest,
    CompareRequest,
    JobAccepted,
)
from app.worker.tasks import run_analysis, run_compare

router = APIRouter()


def _require_ready(db: Session, owner_id: str, ids: list[uuid.UUID]) -> None:
    rows = db.scalars(select(Document).where(Document.owner_id == owner_id, Document.id.in_(ids))).all()
    found = {d.id: d for d in rows}
    if len(found) != len(set(ids)):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Document not found")
    if any(d.status != "ready" for d in rows):
        raise HTTPException(status.HTTP_409_CONFLICT, "Documents must finish processing first")


def _check_revision(db: Session, owner_id: str, revision_of: uuid.UUID | None, kind: str) -> Review | None:
    if not revision_of:
        return None
    prev = owned_or_404(db, Review, revision_of, owner_id, "Review")
    if prev.kind != kind:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"revision_of must be a {kind} review")
    return prev


def _focus(requested: str | None, prev: Review | None) -> str | None:
    """Blank means no focus (default prompt). A revision without a new focus keeps the original one."""
    focus = (requested or "").strip()
    if not focus and prev is not None:
        focus = str((prev.content or {}).get("focus") or "").strip()
    return focus or None


@router.post("/analyze", response_model=JobAccepted, status_code=status.HTTP_202_ACCEPTED, tags=["analysis"])
def analyze(req: AnalyzeRequest, user: CurrentUser = Depends(get_current_user), db: Session = Depends(get_db),
            settings: Settings = Depends(get_settings), keys: AIKeys | None = Depends(ai_keys)):
    ratelimit.enforce("llm_jobs", user.id, settings.rate_limit_llm_jobs_per_minute)
    _require_ready(db, user.id, [req.document_id])
    prev = _check_revision(db, user.id, req.revision_of, "analysis")
    job = Job(owner_id=user.id, kind="analysis", status="queued", document_id=req.document_id,
              params={"document_id": str(req.document_id), "focus": _focus(req.focus, prev),
                      "revision_of": str(req.revision_of) if req.revision_of else None})
    db.add(job)
    db.commit()
    enqueue(run_analysis, [job.id], keys)
    return JobAccepted(job_id=job.id, status="queued")


@router.post("/compare", response_model=JobAccepted, status_code=status.HTTP_202_ACCEPTED, tags=["analysis"])
def compare(req: CompareRequest, user: CurrentUser = Depends(get_current_user), db: Session = Depends(get_db),
            settings: Settings = Depends(get_settings), keys: AIKeys | None = Depends(ai_keys)):
    ratelimit.enforce("llm_jobs", user.id, settings.rate_limit_llm_jobs_per_minute)
    ids = list(dict.fromkeys(req.document_ids))
    if not 2 <= len(ids) <= settings.compare_max_documents:
        raise HTTPException(status.HTTP_400_BAD_REQUEST,
                            f"Compare between 2 and {settings.compare_max_documents} different documents")
    _require_ready(db, user.id, ids)
    prev = _check_revision(db, user.id, req.revision_of, "compare")
    job = Job(owner_id=user.id, kind="compare", status="queued",
              params={"document_ids": [str(i) for i in ids], "focus": _focus(req.focus, prev),
                      "revision_of": str(req.revision_of) if req.revision_of else None})
    db.add(job)
    db.commit()
    enqueue(run_compare, [job.id], keys)
    return JobAccepted(job_id=job.id, status="queued")
