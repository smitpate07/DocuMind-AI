import logging
import uuid
from datetime import UTC, datetime

from fastapi import HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.db.models import Job
from app.db.session import session_scope
from app.llm.keys import AIKeys, from_headers, seal
from app.worker import tracking
from app.worker.celery_app import celery_app

log = logging.getLogger(__name__)


def owned_or_404(db: Session, model, obj_id: uuid.UUID, owner_id: str, what: str):
    obj = db.scalar(select(model).where(model.id == obj_id, model.owner_id == owner_id))
    if obj is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"{what} not found")
    return obj


def enqueue(task, job_ids: list[uuid.UUID], keys: AIKeys | None = None) -> None:
    """Send tasks only after the job rows are committed, so a fast worker always finds them.

    With processing trace on, a 'queued' row per task is written to Supabase first (one call for the batch),
    so tasks waiting in Redis are visible even when no worker is running.
    """
    if not job_ids:
        return
    sealed = seal(keys)
    queued_at = datetime.now(UTC)
    task_ids = {job_id: str(uuid.uuid4()) for job_id in job_ids}
    if tracking.enabled():
        queue = (celery_app.conf.task_routes or {}).get(task.name, {}).get("queue", "celery")
        with session_scope() as db:
            jobs = {j.id: tracking.describe_job(db, j) for j in db.scalars(select(Job).where(Job.id.in_(job_ids)))}
        tracking.record_queued([{"task_id": task_ids[j], "queue": queue, "queued_at": queued_at,
                                 "job": jobs.get(j, {"id": j, "kind": "unknown"})} for j in job_ids])
    for job_id in job_ids:
        try:
            # queued_at lets the worker measure how long the task waited in Redis.
            kwargs = {"queued_at": queued_at.isoformat()}
            if sealed:
                kwargs["sealed_keys"] = sealed  # encrypted; the worker decrypts it in memory for this job only
            # kwargsrepr: what logs/monitoring show instead of the real arguments (never the key, even encrypted)
            shown = {"queued_at": kwargs["queued_at"], "sealed_keys": "****" if sealed else None}
            task.apply_async(args=[str(job_id)], kwargs=kwargs, task_id=task_ids[job_id], kwargsrepr=repr(shown))
        except Exception as exc:
            log.exception("failed to enqueue task", extra={"task_id": str(job_id)})
            tracking.mark_enqueue_failed(task_ids[job_id], f"Could not queue: {exc.__class__.__name__}")
            with session_scope() as db:
                job = db.get(Job, job_id)
                if job is not None:
                    job.status, job.error = "failed", "Could not queue the job. Please try again."


def ai_keys(request: Request) -> AIKeys | None:
    """The caller's own AI keys from the request headers (None in platform mode). Never stored."""
    if get_settings().ai_keys_mode == "platform":
        return None
    return from_headers(request.headers)


def optional_ai_keys(request: Request) -> AIKeys | None:
    """Like ai_keys, but None when no key was sent at all (for steps that may not need one). A key that was sent
    but is unusable (e.g. a provider that is no longer supported) still gets its specific error."""
    if get_settings().ai_keys_mode == "platform":
        return None
    if not (request.headers.get("x-ai-key") or request.headers.get("x-ai-provider")):
        return None
    return from_headers(request.headers)
