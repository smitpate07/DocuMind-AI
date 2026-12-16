"""Celery tasks: thin wrappers that add retries, make sure every job ends in succeeded or failed, and record a
processing trace (queue, broker, worker, timings, attempts) in Supabase."""

import logging
import uuid

from celery import Task
from celery.exceptions import SoftTimeLimitExceeded

from app.db.models import Job
from app.db.session import session_scope
from app.llm.keys import AIKeyRejected, AIKeyRequired, unseal
from app.services import analysis, ingestion
from app.services.analysis import AnalysisError
from app.worker import tracking
from app.worker.celery_app import celery_app

log = logging.getLogger(__name__)
GENERIC_ERROR = "Processing failed. Please try again later."


def _job_info(job_id: uuid.UUID) -> dict:
    with session_scope() as db:
        job = db.get(Job, job_id)
        if job is None:
            return {"id": str(job_id), "kind": "unknown"}
        return tracking.describe_job(db, job)


KEY_ERRORS = (AIKeyRequired, AIKeyRejected)  # retrying can't fix a missing or rejected key


def _run(task: Task, job_id: str, fn, mark_failed, user_errors: tuple[type[Exception], ...],
         queued_at: str | None, sealed_keys: str | None = None) -> None:
    jid = uuid.UUID(job_id)
    req = task.request
    attempt = req.retries + 1
    started = tracking.now()
    # A retry is re-queued with an ETA; its wait starts then, not at the original upload.
    queued = tracking.parse_ts(req.eta) if attempt > 1 else tracking.parse_ts(queued_at)
    run_id = None
    if tracking.enabled():
        run_id = tracking.start_run(task_id=req.id or job_id, attempt=attempt, job=_job_info(jid),
                                    queue=(req.delivery_info or {}).get("routing_key"), hostname=req.hostname,
                                    queued_at=queued, started_at=started)
    trace = run_id is not None

    def finish(status: str, error: str | None = None) -> None:
        tracking.finish_run(run_id, status=status, started_at=started, error=error)

    try:
        fn(jid, unseal(sealed_keys))  # the key exists only in this worker's memory, for this job
    except user_errors + KEY_ERRORS as exc:  # deterministic: retrying won't help
        mark_failed(jid, str(exc))
        finish("failed", str(exc))
    except SoftTimeLimitExceeded:
        mark_failed(jid, "Processing took too long and was stopped.")
        finish("failed", "soft time limit exceeded")
    except Exception as exc:
        if req.retries < task.max_retries:
            log.warning("task failed, retrying", extra={"task_id": job_id}, exc_info=True)
            finish("retrying", f"{exc.__class__.__name__}: {exc}")
            raise task.retry(exc=exc, countdown=min(30 * 2 ** req.retries, 300)) from exc
        log.exception("task failed permanently", extra={"task_id": job_id})
        mark_failed(jid, GENERIC_ERROR)
        finish("failed", f"{exc.__class__.__name__}: {exc}")
    else:
        # Services record some failures themselves (e.g. an unreadable PDF) and return normally,
        # so the job row, not the absence of an exception, decides the outcome.
        if trace:
            status, error = _job_outcome(jid)
            finish(status, error)


def _job_outcome(job_id: uuid.UUID) -> tuple[str, str | None]:
    with session_scope() as db:
        job = db.get(Job, job_id)
        if job is not None and job.status == "failed":
            return "failed", job.error
        return "succeeded", None


@celery_app.task(name="documind.ingest_document", bind=True, max_retries=3)
def ingest_document(self: Task, job_id: str, queued_at: str | None = None, sealed_keys: str | None = None) -> None:
    _run(self, job_id, ingestion.run_ingestion, ingestion.mark_failed, (), queued_at, sealed_keys)


@celery_app.task(name="documind.run_analysis", bind=True, max_retries=2)
def run_analysis(self: Task, job_id: str, queued_at: str | None = None, sealed_keys: str | None = None) -> None:
    _run(self, job_id, analysis.run_analysis, analysis.mark_failed, (AnalysisError,), queued_at, sealed_keys)


@celery_app.task(name="documind.run_compare", bind=True, max_retries=2)
def run_compare(self: Task, job_id: str, queued_at: str | None = None, sealed_keys: str | None = None) -> None:
    _run(self, job_id, analysis.run_compare, analysis.mark_failed, (AnalysisError,), queued_at, sealed_keys)
