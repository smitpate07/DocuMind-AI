"""Analysis-only uploads: parsed but not indexed, hidden from the workspace list, usable in Analyze/Compare,
promoted when uploaded as a normal document, and purged after the retention period."""

from datetime import UTC, datetime, timedelta

from conftest import auth
from sqlalchemy import update

CONTRACT = b"Master Services Agreement. Payment term is 45 days. Termination needs 90 days notice."
POLICY = b"Travel Policy. Economy class for flights under six hours. Hotels capped at 200 dollars."


def upload(client, name, data, purpose="analysis"):
    r = client.post(f"/api/documents?purpose={purpose}", headers=auth(), files=[("files", (name, data, "text/plain"))])
    assert r.status_code == 202, r.text
    return r.json()


def test_analysis_upload_is_parsed_but_not_indexed_or_listed(client):
    doc = upload(client, "contract.txt", CONTRACT)["documents"][0]
    got = client.get(f"/api/documents/{doc['id']}", headers=auth()).json()
    assert got["status"] == "ready" and got["purpose"] == "analysis"
    assert got["chunk_count"] == 0 and got["page_count"] == 1 and got["expires_at"]

    assert client.get("/api/documents", headers=auth()).json() == []  # workspace list stays clean
    listed = client.get("/api/documents?purpose=analysis", headers=auth()).json()
    assert [d["id"] for d in listed] == [doc["id"]]
    assert len(client.get("/api/documents?purpose=all", headers=auth()).json()) == 1

    answer = client.post("/api/chat", headers=auth(), json={"question": "payment term"}).json()
    assert answer["citations"] == []  # not searchable by Ask AI


def test_analyze_an_analysis_only_upload(client):
    doc_id = upload(client, "contract.txt", CONTRACT)["documents"][0]["id"]
    job_id = client.post("/api/analyze", headers=auth(), json={"document_id": doc_id}).json()["job_id"]
    job = client.get(f"/api/jobs/{job_id}", headers=auth()).json()
    assert job["status"] == "succeeded" and job["review_id"]


def test_compare_mixes_workspace_documents_and_uploads(client):
    library = upload(client, "policy.txt", POLICY, purpose="library")["documents"][0]["id"]
    scratch = upload(client, "contract.txt", CONTRACT)["documents"][0]["id"]
    job_id = client.post("/api/compare", headers=auth(), json={"document_ids": [library, scratch]}).json()["job_id"]
    job = client.get(f"/api/jobs/{job_id}", headers=auth()).json()
    assert job["status"] == "succeeded"
    review = client.get(f"/api/reviews/{job['review_id']}", headers=auth()).json()
    assert [d["filename"] for d in review["content"]["source_documents"]] == ["policy.txt", "contract.txt"]


def test_uploading_the_same_file_to_the_workspace_promotes_it(client):
    doc_id = upload(client, "contract.txt", CONTRACT)["documents"][0]["id"]
    again = upload(client, "contract.txt", CONTRACT, purpose="library")
    assert [d["id"] for d in again["documents"]] == [doc_id]  # same document, now indexed
    got = client.get(f"/api/documents/{doc_id}", headers=auth()).json()
    assert got["purpose"] == "library" and got["expires_at"] is None and got["chunk_count"] >= 1
    assert client.post("/api/chat", headers=auth(), json={"question": "payment term"}).json()["citations"]


def test_workspace_document_uploaded_for_analysis_stays_in_workspace(client):
    doc_id = upload(client, "policy.txt", POLICY, purpose="library")["documents"][0]["id"]
    again = upload(client, "policy.txt", POLICY)
    assert again["duplicates"][0]["id"] == doc_id and again["duplicates"][0]["purpose"] == "library"


def test_expired_uploads_are_purged(client):
    from app.db.models import Document
    from app.db.session import session_scope

    doc_id = upload(client, "contract.txt", CONTRACT)["documents"][0]["id"]
    keep_id = upload(client, "policy.txt", POLICY)["documents"][0]["id"]
    with session_scope() as db:
        db.execute(update(Document).where(Document.id == doc_id)
                   .values(expires_at=datetime.now(UTC) - timedelta(minutes=1)))
    listed = client.get("/api/documents?purpose=analysis", headers=auth()).json()
    assert [d["id"] for d in listed] == [keep_id]
    assert client.get(f"/api/documents/{doc_id}", headers=auth()).status_code == 404


def test_invalid_purpose_is_rejected(client):
    r = client.post("/api/documents?purpose=bogus", headers=auth(), files=[("files", ("a.txt", b"x", "text/plain"))])
    assert r.status_code == 422


def test_delete_analysis_upload(client):
    from pathlib import Path

    from app.core.config import get_settings

    doc_id = upload(client, "contract.txt", CONTRACT)["documents"][0]["id"]
    stored = list(Path(get_settings().storage_local_path).rglob(f"analysis/*/{doc_id}/contract.txt"))
    assert len(stored) == 1

    assert client.delete(f"/api/documents/{doc_id}", headers=auth()).status_code == 204
    assert client.get("/api/documents?purpose=analysis", headers=auth()).json() == []
    assert not stored[0].exists()  # the stored file is removed too
    assert client.post("/api/analyze", headers=auth(), json={"document_id": doc_id}).status_code == 404
    assert client.delete(f"/api/documents/{doc_id}", headers=auth("user-b")).status_code == 404
