"""End-to-end through the HTTP API with real Postgres/Redis, eager Celery and fake models."""

import json

from conftest import auth

CONTRACT = (b"Master Services Agreement between Acme Corp and Globex Ltd.\n"
            b"The payment term is 45 days from invoice date.\n"
            b"Either party may terminate with 90 days written notice.\n")
POLICY = (b"Travel Policy.\nEmployees must book economy class for flights under six hours.\n"
          b"Hotel expenses are capped at 200 dollars per night.\n")


def upload(client, name, data, user="user-a"):
    r = client.post("/api/documents", headers=auth(user), files=[("files", (name, data, "text/plain"))])
    assert r.status_code == 202, r.text
    return r.json()


def test_requires_auth(client):
    assert client.get("/api/documents").status_code == 401
    assert client.get("/api/documents", headers={"Authorization": "Bearer nonsense"}).status_code == 401


def test_health(client):
    assert client.get("/healthz").json() == {"status": "ok"}
    assert client.get("/readyz").status_code == 200


def test_upload_ingest_dedupe_and_reject(client):
    body = client.post("/api/documents", headers=auth(), files=[
        ("files", ("contract.txt", CONTRACT, "text/plain")),
        ("files", ("virus.exe", b"MZ....", "application/octet-stream")),
    ]).json()
    assert len(body["documents"]) == 1 and body["rejected"][0]["filename"] == "virus.exe"
    doc_id = body["documents"][0]["id"]
    job = client.get(f"/api/jobs/{body['job_ids'][doc_id]}", headers=auth()).json()
    assert job["status"] == "succeeded" and job["progress"] == 100
    doc = client.get(f"/api/documents/{doc_id}", headers=auth()).json()
    assert doc["status"] == "ready" and doc["chunk_count"] >= 1

    again = upload(client, "contract-copy.txt", CONTRACT)
    assert again["documents"] == [] and again["duplicates"][0]["id"] == doc_id

    page = client.get(f"/api/documents/{doc_id}/pages/1", headers=auth()).json()
    assert "45 days" in page["text"]


def test_chat_cites_sources_and_keeps_history(client):
    doc_id = upload(client, "contract.txt", CONTRACT)["documents"][0]["id"]
    r = client.post("/api/chat", headers=auth(), json={"question": "What is the payment term in days?"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["grounded"] and body["citations"][0]["document_id"] == doc_id
    assert "[S1]" in body["answer"]

    follow = client.post("/api/chat", headers=auth(),
                         json={"question": "And the termination notice?", "conversation_id": body["conversation_id"]})
    assert follow.status_code == 200
    conv = client.get(f"/api/conversations/{body['conversation_id']}", headers=auth()).json()
    assert [m["role"] for m in conv["messages"]] == ["user", "assistant", "user", "assistant"]


def test_chat_without_documents_says_no_evidence(client):
    body = client.post("/api/chat", headers=auth(), json={"question": "What is the payment term?"}).json()
    assert not body["grounded"] and body["citations"] == []


def test_chat_stream_events(client):
    upload(client, "contract.txt", CONTRACT)
    with client.stream("POST", "/api/chat/stream", headers=auth(),
                       json={"question": "termination notice days"}) as r:
        assert r.status_code == 200
        raw = "".join(r.iter_text())
    events = [block.split("\n", 1) for block in raw.strip().split("\n\n")]
    names = [e[0].removeprefix("event: ") for e in events]
    # LangGraph progress first, then the sources (once, before any token), the answer tokens, and done.
    first_meta = names.index("meta")
    assert names[:first_meta] and set(names[:first_meta]) == {"step"} and names.count("meta") == 1
    assert names[first_meta + 1] == "token" and names[-1] == "done"
    steps = [json.loads(e[1].removeprefix("data: "))["step"] for e in events[:first_meta]]
    assert steps == ["searching", "grading"]
    meta = json.loads(events[first_meta][1].removeprefix("data: "))
    assert meta["conversation_id"] and meta["sources"]
    done = json.loads(events[-1][1].removeprefix("data: "))
    assert done["grounded"] and done["citations"]


def test_users_are_isolated(client):
    doc_id = upload(client, "contract.txt", CONTRACT, user="user-a")["documents"][0]["id"]
    assert client.get(f"/api/documents/{doc_id}", headers=auth("user-b")).status_code == 404
    assert client.get("/api/documents", headers=auth("user-b")).json() == []
    body = client.post("/api/chat", headers=auth("user-b"), json={"question": "payment term"}).json()
    assert body["citations"] == []
    assert client.delete(f"/api/documents/{doc_id}", headers=auth("user-b")).status_code == 404


def test_analysis_review_report_flow(client):
    doc_id = upload(client, "contract.txt", CONTRACT)["documents"][0]["id"]
    accepted = client.post("/api/analyze", headers=auth(), json={"document_id": doc_id})
    assert accepted.status_code == 202, accepted.text
    job = client.get(f"/api/jobs/{accepted.json()['job_id']}", headers=auth()).json()
    assert job["status"] == "succeeded", job
    review_id = job["review_id"]

    review = client.get(f"/api/reviews/{review_id}", headers=auth()).json()
    assert review["status"] == "pending" and review["kind"] == "analysis"
    assert client.get(f"/api/reports/{review_id}/download", headers=auth()).status_code == 409

    edited = client.put(f"/api/reviews/{review_id}", headers=auth(), json={
        "content": {**review["content"], "summary": "Edited by reviewer."}, "reviewer_notes": "Looks good",
        "status": "approved"}).json()
    assert edited["status"] == "approved" and edited["content"]["summary"] == "Edited by reviewer."
    assert [r["id"] for r in client.get("/api/reports", headers=auth()).json()] == [review_id]

    pdf = client.get(f"/api/reports/{review_id}/download?format=pdf", headers=auth())
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF")
    docx = client.get(f"/api/reports/{review_id}/download?format=docx", headers=auth())
    assert docx.status_code == 200 and docx.content.startswith(b"PK")


def test_compare_and_revision(client):
    a = upload(client, "contract.txt", CONTRACT)["documents"][0]["id"]
    b = upload(client, "policy.txt", POLICY)["documents"][0]["id"]
    assert client.post("/api/compare", headers=auth(), json={"document_ids": [a, a]}).status_code == 400
    resp = client.post("/api/compare", headers=auth(), json={"document_ids": [a, b], "focus": "costs"})
    job_id = resp.json()["job_id"]
    job = client.get(f"/api/jobs/{job_id}", headers=auth()).json()
    assert job["status"] == "succeeded"
    review = client.get(f"/api/reviews/{job['review_id']}", headers=auth()).json()
    assert [d["label"] for d in review["content"]["source_documents"]] == ["D1", "D2"]

    client.put(f"/api/reviews/{review['id']}", headers=auth(),
               json={"status": "changes_requested", "reviewer_notes": "Add more on costs"})
    rev_job = client.post("/api/compare", headers=auth(),
                          json={"document_ids": [a, b], "revision_of": review["id"]}).json()["job_id"]
    rev = client.get(f"/api/reviews/{client.get(f'/api/jobs/{rev_job}', headers=auth()).json()['review_id']}",
                     headers=auth()).json()
    assert rev["revision_of"] == review["id"]


def test_instructions_roundtrip(client):
    assert {i["workflow"] for i in client.get("/api/instructions", headers=auth()).json()} == {
        "chat", "analysis", "compare"}
    r = client.put("/api/instructions/chat", headers=auth(), json={"text": "Answer in bullet points."})
    assert r.status_code == 200
    saved = {i["workflow"]: i["text"] for i in client.get("/api/instructions", headers=auth()).json()}
    assert saved["chat"] == "Answer in bullet points."
    assert client.put("/api/instructions/bogus", headers=auth(), json={"text": "x"}).status_code == 422


def test_delete_document_removes_chunks(client):
    doc_id = upload(client, "contract.txt", CONTRACT)["documents"][0]["id"]
    assert client.delete(f"/api/documents/{doc_id}", headers=auth()).status_code == 204
    assert client.get(f"/api/documents/{doc_id}", headers=auth()).status_code == 404
    body = client.post("/api/chat", headers=auth(), json={"question": "payment term"}).json()
    assert body["citations"] == []


def test_usage_summary(client):
    doc_id = upload(client, "contract.txt", CONTRACT)["documents"][0]["id"]
    client.post("/api/chat", headers=auth(), json={"question": "What is the payment term?"})
    job_id = client.post("/api/analyze", headers=auth(), json={"document_id": doc_id}).json()["job_id"]
    review_id = client.get(f"/api/jobs/{job_id}", headers=auth()).json()["review_id"]
    client.put(f"/api/reviews/{review_id}", headers=auth(), json={"status": "approved"})

    u = client.get("/api/usage?days=7", headers=auth()).json()
    assert u["documents"]["total"] == 1 and u["documents"]["ready"] == 1 and u["documents"]["pages"] == 1
    assert u["chat"]["questions"] == 1 and u["chat"]["cited_answers"] == 1 and u["chat"]["conversations"] == 1
    assert u["analyses"]["analyses"] == 1 and u["analyses"]["reports"] == 1
    assert len(u["daily"]) == 7
    today = u["daily"][-1]
    assert today["uploads"] == 1 and today["questions"] == 1 and today["analyses"] == 1
    kinds = {e["kind"] for e in u["recent"]}
    assert {"upload", "question", "review"} <= kinds

    other = client.get("/api/usage", headers=auth("user-b")).json()  # strictly per user
    assert other["documents"]["total"] == 0 and other["chat"]["questions"] == 0 and other["recent"] == []
    assert client.get("/api/usage?days=500", headers=auth()).status_code == 422
