"""Optional focus for Analyze: steers the prompt when given, default analysis when blank, kept on revisions."""

from conftest import auth

from app.llm.providers import FakeChat

CONTRACT = (b"Master Services Agreement between Acme Corp and Globex Ltd.\n"
            b"The payment term is 45 days from invoice date.\n")


def _ready_doc(client):
    r = client.post("/api/documents", headers=auth(), files=[("files", ("contract.txt", CONTRACT, "text/plain"))])
    return r.json()["documents"][0]["id"]


def _review(client, job_id):
    job = client.get(f"/api/jobs/{job_id}", headers=auth()).json()
    assert job["status"] == "succeeded", job
    return client.get(f"/api/reviews/{job['review_id']}", headers=auth()).json()


def _capture_prompts(monkeypatch):
    sent: list[str] = []
    original = FakeChat.complete

    def spy(self, system, messages, **kwargs):
        sent.append(messages[-1]["content"])
        return original(self, system, messages, **kwargs)

    monkeypatch.setattr(FakeChat, "complete", spy)
    return sent


def test_analysis_without_focus_uses_default_prompt(client, monkeypatch):
    sent = _capture_prompts(monkeypatch)
    doc_id = _ready_doc(client)
    job_id = client.post("/api/analyze", headers=auth(), json={"document_id": doc_id, "focus": "   "}).json()["job_id"]
    review = _review(client, job_id)
    assert "focus" not in review["content"]
    assert not any("ANALYSIS FOCUS" in text for text in sent)


def test_analysis_focus_steers_prompt_and_is_kept_on_revision(client, monkeypatch):
    sent = _capture_prompts(monkeypatch)
    doc_id = _ready_doc(client)
    job_id = client.post("/api/analyze", headers=auth(),
                         json={"document_id": doc_id, "focus": "payment terms"}).json()["job_id"]
    review = _review(client, job_id)
    assert review["content"]["focus"] == "payment terms"
    assert list(review["content"])[0] == "focus"
    assert any("ANALYSIS FOCUS: payment terms" in text for text in sent)

    sent.clear()
    client.put(f"/api/reviews/{review['id']}", headers=auth(),
               json={"status": "changes_requested", "reviewer_notes": "More detail please"})
    rev_job = client.post("/api/analyze", headers=auth(),
                          json={"document_id": doc_id, "revision_of": review["id"]}).json()["job_id"]
    revision = _review(client, rev_job)
    assert revision["content"]["focus"] == "payment terms"
    assert any("ANALYSIS FOCUS: payment terms" in text for text in sent)


def test_analysis_focus_length_is_limited(client):
    doc_id = _ready_doc(client)
    r = client.post("/api/analyze", headers=auth(), json={"document_id": doc_id, "focus": "x" * 1001})
    assert r.status_code == 422
