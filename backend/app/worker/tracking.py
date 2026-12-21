"""Processing trace in Supabase `public.processing_runs`: one row per run of a Celery task.

Lifecycle of a row:
  API enqueues task      -> row inserted as 'queued'            (shows tasks piling up when no worker runs)
  worker picks it up     -> that row becomes 'started'          (worker hostname/pid, time waited in Redis)
  run ends               -> 'succeeded' | 'failed' | 'retrying' (+ error message, run time)
A retry, or a redelivery after a worker crash, is a new run and gets a NEW row, so a crashed run's row stays
'started' as evidence instead of being overwritten.

Best-effort by design: a slow or unavailable Supabase never delays a job beyond the request timeout and never
fails it. If a write fails, the worker logs a warning and that row is missing or not updated.
"""

import logging
import os
import uuid
from datetime import UTC, datetime
from functools import lru_cache
from urllib.parse import urlparse

import httpx

from app.core.config import get_settings

log = logging.getLogger(__name__)
TABLE = "/processing_runs"


def enabled() -> bool:
    s = get_settings()
    return bool(s.supabase_url and s.supabase_service_role_key)


@lru_cache
def _client() -> httpx.Client:
    s = get_settings()
    key = s.supabase_service_role_key or ""
    headers = {"apikey": key, "Content-Type": "application/json"}
    if not key.startswith("sb_secret_"):  # legacy service_role keys are JWTs and also go in Authorization
        headers["Authorization"] = f"Bearer {key}"
    return httpx.Client(base_url=f"{s.supabase_url.rstrip('/')}/rest/v1", headers=headers,
                        timeout=s.tracking_timeout_seconds)


def broker_scheme() -> str:
    return urlparse(get_settings().celery_broker_url or "").scheme or "unknown"


def now() -> datetime:
    return datetime.now(UTC)


def ms_between(start: datetime | None, end: datetime | None) -> int | None:
    if start is None or end is None:
        return None
    return max(0, int((end - start).total_seconds() * 1000))


def parse_ts(value: str | datetime | None) -> datetime | None:
    if not value:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=UTC)
    try:
        ts = datetime.fromisoformat(value)
    except ValueError:
        return None
    return ts if ts.tzinfo else ts.replace(tzinfo=UTC)


def _iso(ts: datetime | None) -> str | None:
    return ts.isoformat() if ts else None


def _clip(error: str | None) -> str | None:
    return error[:2000] if error else None


def _send(method: str, params: dict | None, body, *, want_rows: bool = False):
    """One PostgREST call. Returns the response rows (when asked) or True; None if it failed. Never raises."""
    if not enabled():
        return None
    headers = {"Prefer": "return=representation" if want_rows else "return=minimal"}
    try:
        resp = _client().request(method, TABLE, params=params, json=body, headers=headers)
    except Exception:
        log.warning("processing trace write failed", exc_info=True)
        return None
    if resp.status_code >= 300:
        log.warning("processing trace rejected by Supabase: %s %s", resp.status_code, resp.text[:300])
        return None
    return resp.json() if want_rows else True


def describe_job(db, job) -> dict:
    """Job details for a trace row, including the file name(s) from the backend's documents table.
    Uploads and analyses have one document; a comparison lists all its documents' names, comma-separated."""
    from sqlalchemy import select

    from app.db.models import Document

    ids = [job.document_id] if job.document_id else [uuid.UUID(i) for i in (job.params or {}).get("document_ids", [])]
    names = dict(db.execute(select(Document.id, Document.filename).where(Document.id.in_(ids))).all()) if ids else {}
    filename = ", ".join(names[i] for i in ids if i in names) or None
    return {"id": job.id, "kind": job.kind, "owner_id": job.owner_id, "document_id": job.document_id,
            "filename": filename[:1000] if filename else None}


def job_fields(job: dict) -> dict:
    """The job columns of a row, from describe_job()'s output."""
    doc = job.get("document_id")
    return {"job_id": str(job.get("id")), "kind": job.get("kind"), "owner_id": job.get("owner_id"),
            "document_id": str(doc) if doc else None, "filename": job.get("filename")}


# ------------------------------------------------------------------------------------------------ API
def record_queued(entries: list[dict]) -> None:
    """Insert 'queued' rows for tasks about to be sent to Redis (one call for the whole upload).
    Each entry: {task_id, queue, job (Job or dict), queued_at}."""
    rows = [{"id": str(uuid.uuid4()), "celery_task_id": e["task_id"], "attempt": 1, **job_fields(e["job"]),
             "queue": e["queue"], "broker": broker_scheme(), "status": "queued",
             "queued_at": _iso(e["queued_at"]), "updated_at": _iso(e["queued_at"])} for e in entries]
    if rows:
        _send("POST", None, rows)


def mark_enqueue_failed(task_id: str, error: str) -> None:
    _send("PATCH", {"celery_task_id": f"eq.{task_id}", "status": "eq.queued"},
          {"status": "failed", "error": _clip(error), "finished_at": _iso(now()), "updated_at": _iso(now())})


# --------------------------------------------------------------------------------------------- Worker
def start_run(*, task_id: str, attempt: int, job: dict, queue: str | None, hostname: str | None,
              queued_at: datetime | None, started_at: datetime) -> str | None:
    """Mark the run started. Claims the API's 'queued' row on a first delivery; otherwise (retry, redelivery
    after a crash, or the queued write was lost) inserts a new row. Returns the row id, or None."""
    fields = {"attempt": attempt, "queue": queue, "broker": broker_scheme(), "worker_hostname": hostname,
              "worker_pid": os.getpid(), "status": "started", "started_at": _iso(started_at),
              "wait_ms": ms_between(queued_at, started_at), "updated_at": _iso(started_at)}
    if not queue:  # keep the queue the API recorded rather than blanking it
        fields.pop("queue")
    if attempt == 1:
        claimed = _send("PATCH", {"celery_task_id": f"eq.{task_id}", "status": "eq.queued", "select": "id"},
                        fields, want_rows=True)
        if claimed:
            return claimed[0]["id"]
    row_id = str(uuid.uuid4())
    row = {"id": row_id, "celery_task_id": task_id, **job_fields(job), "queued_at": _iso(queued_at), **fields}
    return row_id if _send("POST", None, row) else None


def finish_run(row_id: str | None, *, status: str, started_at: datetime, error: str | None = None) -> None:
    if not row_id:
        return
    finished = now()
    _send("PATCH", {"id": f"eq.{row_id}"},
          {"status": status, "error": _clip(error), "finished_at": _iso(finished),
           "run_ms": ms_between(started_at, finished), "updated_at": _iso(finished)})
