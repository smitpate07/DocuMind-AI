"""Processing trace to Supabase: queued -> started -> outcome per run, new rows for retries/redeliveries,
and failures of Supabase never break a job."""

import json
import uuid

import httpx
import pytest
from conftest import auth

from app.core.config import get_settings
from app.worker import tracking


class FakePostgrest:
    """Just enough of Supabase's REST API (PostgREST) for processing_runs: insert, filtered update."""

    def __init__(self):
        self.rows: list[dict] = []

    def _matches(self, row, params):
        for key, cond in params.items():
            if key == "select":
                continue
            op, _, value = cond.partition(".")
            assert op == "eq"
            if str(row.get(key)) != value:
                return False
        return True

    def handle(self, request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/rest/v1/processing_runs"
        assert request.headers["apikey"] == "sb_secret_test"
        assert "authorization" not in request.headers  # new secret keys are not bearer JWTs
        body = json.loads(request.content) if request.content else None
        if request.method == "POST":
            self.rows.extend(body if isinstance(body, list) else [body])
            return httpx.Response(201)
        if request.method == "PATCH":
            hit = [r for r in self.rows if self._matches(r, dict(request.url.params))]
            for r in hit:
                r.update(body)
            if "return=representation" in request.headers.get("prefer", ""):
                return httpx.Response(200, json=[{"id": r["id"]} for r in hit])
            return httpx.Response(204)
        raise AssertionError(request.method)


@pytest.fixture
def supabase(monkeypatch):
    fake = FakePostgrest()
    settings = get_settings().model_copy(update={"supabase_url": "https://example.supabase.co",
                                                 "supabase_service_role_key": "sb_secret_test"})
    monkeypatch.setattr(tracking, "get_settings", lambda: settings)
    client = httpx.Client(base_url="https://example.supabase.co/rest/v1", transport=httpx.MockTransport(fake.handle),
                          headers={"apikey": "sb_secret_test"})
    monkeypatch.setattr(tracking, "_client", lambda: client)
    return fake


def upload(client, name, data, ctype="text/plain"):
    body = client.post("/api/documents", headers=auth(), files=[("files", (name, data, ctype))]).json()
    doc_id = body["documents"][0]["id"]
    return doc_id, str(body["job_ids"][doc_id])


def test_queued_row_is_claimed_and_completed(client, supabase):
    doc_id, job_id = upload(client, "a.txt", b"Payment is due in 30 days.")
    assert len(supabase.rows) == 1  # the API's queued row was claimed by the worker, not duplicated
    row = supabase.rows[0]
    assert row["status"] == "succeeded" and row["error"] is None
    assert row["job_id"] == job_id and row["document_id"] == doc_id and row["kind"] == "ingest"
    assert row["filename"] == "a.txt"
    assert row["owner_id"] == "user-a" and row["broker"] == "redis" and row["queue"] == "ingest"
    assert row["queued_at"] and row["started_at"] and row["finished_at"]
    assert row["wait_ms"] >= 0 and row["run_ms"] >= 0 and row["worker_pid"] > 0 and row["attempt"] == 1


def test_queued_row_stays_queued_without_a_worker(client, supabase, monkeypatch):
    from app.worker.tasks import ingest_document

    monkeypatch.setattr(ingest_document, "apply_async", lambda *a, **k: None)  # nobody consumes the queue
    upload(client, "b.txt", b"Notice period is 60 days.")
    assert [r["status"] for r in supabase.rows] == ["queued"]
    assert "started_at" not in supabase.rows[0]  # no worker ever touched it


def test_enqueue_failure_marks_queued_row_failed(client, supabase, monkeypatch):
    from app.worker.tasks import ingest_document

    def broken(*a, **k):
        raise ConnectionError("redis down")

    monkeypatch.setattr(ingest_document, "apply_async", broken)
    upload(client, "c.txt", b"Warranty lasts 24 months.")
    assert [r["status"] for r in supabase.rows] == ["failed"]
    assert "ConnectionError" in supabase.rows[0]["error"]


def test_unreadable_file_is_recorded_as_failed_with_error(client, supabase):
    doc_id, _ = upload(client, "broken.pdf", b"%PDF-1.4 not really a pdf", "application/pdf")
    assert client.get(f"/api/documents/{doc_id}", headers=auth()).json()["status"] == "failed"
    assert [r["status"] for r in supabase.rows] == ["failed"]
    assert supabase.rows[0]["error"]


def test_compare_records_all_file_names(client, supabase):
    a, _ = upload(client, "contract.txt", b"Payment is due in 30 days.")
    b, _ = upload(client, "policy.txt", b"Travel must be economy class.")
    client.post("/api/compare", headers=auth(), json={"document_ids": [a, b]})
    compare = [r for r in supabase.rows if r["kind"] == "compare"]
    assert len(compare) == 1 and compare[0]["filename"] == "contract.txt, policy.txt"
    assert compare[0]["status"] == "succeeded"


def test_redelivery_after_crash_gets_a_new_row(supabase):
    """A worker died mid-run (row left 'started'); the redelivered run must not overwrite it."""
    job = {"id": str(uuid.uuid4()), "kind": "ingest", "owner_id": "u", "document_id": None}
    first = tracking.start_run(task_id="t-1", attempt=1, job=job, queue="ingest", hostname="w1",
                               queued_at=None, started_at=tracking.now())
    # ...worker w1 crashes here: no finish_run...
    second = tracking.start_run(task_id="t-1", attempt=1, job=job, queue="ingest", hostname="w2",
                                queued_at=None, started_at=tracking.now())
    tracking.finish_run(second, status="succeeded", started_at=tracking.now())
    assert first != second
    by_id = {r["id"]: r for r in supabase.rows}
    assert by_id[first]["status"] == "started" and by_id[first]["worker_hostname"] == "w1"
    assert by_id[second]["status"] == "succeeded" and by_id[second]["worker_hostname"] == "w2"


def test_supabase_outage_does_not_break_processing(client, monkeypatch):
    settings = get_settings().model_copy(update={"supabase_url": "https://example.supabase.co",
                                                 "supabase_service_role_key": "k"})
    monkeypatch.setattr(tracking, "get_settings", lambda: settings)

    def down(request):
        raise httpx.ConnectError("supabase down")

    monkeypatch.setattr(tracking, "_client", lambda: httpx.Client(transport=httpx.MockTransport(down),
                                                                  base_url="https://x"))
    doc_id, _ = upload(client, "d.txt", b"Budget approved at 1.2 million.")
    assert client.get(f"/api/documents/{doc_id}", headers=auth()).json()["status"] == "ready"


def test_disabled_without_key():
    assert not tracking.enabled()  # test settings have no service key
    tracking.record_queued([{"task_id": "x", "queue": "ingest", "queued_at": tracking.now(),
                             "job": {"id": "j", "kind": "ingest"}}])  # no-op, no network
