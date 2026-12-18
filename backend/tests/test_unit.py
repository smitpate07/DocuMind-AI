import time
import uuid

import pytest
from conftest import make_token

from app.core.config import get_settings
from app.core.security import decode_token
from app.rag.chunking import chunk_pages
from app.rag.parsing import Page, parse, sniff_ok
from app.rag.retrieval import Retrieved, rrf_fuse
from app.services.analysis import parse_json
from app.services.chat import finalize_citations
from app.services.ingestion import UploadError, safe_filename, validate_upload


def test_chunks_respect_size_overlap_and_pages():
    text = " ".join(f"Sentence number {i} talks about topic {i % 7}." for i in range(400))
    chunks = chunk_pages([Page(1, text), Page(2, "Short page.")], size=500, overlap=100)
    assert all(len(c.text) <= 500 for c in chunks)
    assert chunks[-1].page == 2 and chunks[-1].text == "Short page."
    assert [c.index for c in chunks] == list(range(len(chunks)))
    first, second = chunks[0].text, chunks[1].text
    assert second.split()[0] in first  # overlap carries context into the next chunk


def test_chunking_rejects_bad_overlap():
    with pytest.raises(ValueError):
        chunk_pages([Page(1, "x")], size=100, overlap=100)


def test_rrf_prefers_items_found_by_both_retrievers():
    a, b, c = (uuid.uuid4() for _ in range(3))
    mk = lambda i, sim=None: Retrieved(i, uuid.uuid4(), "f", 1, "t", similarity=sim)  # noqa: E731
    fused = rrf_fuse([mk(a, 0.9), mk(b, 0.8)], [mk(b), mk(c)])
    assert fused[0].chunk_id == b
    assert {r.chunk_id for r in fused} == {a, b, c}
    assert fused[0].similarity == 0.8


def test_finalize_citations_drops_unknown_ids_and_orders_by_use():
    sources = {"S1": {"id": "S1"}, "S2": {"id": "S2"}}
    text, cites = finalize_citations("Fact two [S2]. Fact one [S1][S9]. Again [S2].", sources)
    assert "[S9]" not in text
    assert [c["id"] for c in cites] == ["S2", "S1"]


@pytest.mark.parametrize("name,expected", [
    ("../../etc/passwd.pdf", "passwd.pdf"),
    ("C:\\Users\\me\\report final.docx", "report final.docx"),
    ("<script>.txt", "script_.txt"),
    ("", "document"),
])
def test_safe_filename(name, expected):
    assert safe_filename(name) == expected


def test_validate_upload_checks_type_and_magic_bytes():
    assert validate_upload("a.txt", b"hello").ext == "txt"
    with pytest.raises(UploadError):
        validate_upload("a.exe", b"MZ")
    with pytest.raises(UploadError):
        validate_upload("fake.pdf", b"not a pdf")
    with pytest.raises(UploadError):
        validate_upload("empty.txt", b"")
    assert sniff_ok("docx", b"PK\x03\x04rest") and not sniff_ok("docx", b"%PDF-")


def test_parse_txt_and_docx():
    import io

    import docx

    pages = parse("txt", "Line one\nLine two é".encode())
    assert pages[0].text.endswith("é")
    d = docx.Document()
    d.add_paragraph("Contract between Acme and Globex.")
    buf = io.BytesIO()
    d.save(buf)
    assert "Acme" in parse("docx", buf.getvalue())[0].text


def test_parse_pdf():
    import pymupdf

    pdf = pymupdf.open()
    pdf.new_page().insert_text((72, 72), "Quarterly revenue grew 12 percent.")
    pages = parse("pdf", pdf.tobytes())
    assert pages[0].number == 1 and "revenue" in pages[0].text


def test_parse_json_tolerates_fences():
    assert parse_json('```json\n{"a": 1}\n```') == {"a": 1}
    with pytest.raises(ValueError):
        parse_json("no json here")


def test_token_validation():
    s = get_settings()
    assert decode_token(make_token("abc"), s)["sub"] == "abc"
    import jwt

    with pytest.raises(jwt.ExpiredSignatureError):
        decode_token(make_token(exp=int(time.time()) - 3600), s)
    with pytest.raises(jwt.InvalidAudienceError):
        decode_token(make_token(aud="other"), s)
    with pytest.raises(jwt.InvalidIssuerError):
        decode_token(make_token(iss="https://evil.example/auth/v1"), s)
    claims = {"sub": "x", "aud": "authenticated", "exp": int(time.time()) + 60}
    forged = jwt.encode(claims, "wrong-secret-xxxxxxxxxxxxxxxxxxxxxxxx", algorithm="HS256")
    with pytest.raises(jwt.InvalidSignatureError):
        decode_token(forged, s)
    unsigned = jwt.encode({"sub": "x"}, key=None, algorithm="none")
    with pytest.raises(jwt.InvalidTokenError):
        decode_token(unsigned, s)


def test_settings_profiles(tmp_path, monkeypatch):
    from app.core import config

    monkeypatch.chdir(tmp_path)
    monkeypatch.delenv("DOCUMIND_PROFILE", raising=False)
    assert config.profile_env_files() == (".env", ".env.local")          # default: local
    with pytest.raises(RuntimeError, match=r"\.env\.cloud"):
        config.profile_env_files("cloud")                                # cloud file must exist
    with pytest.raises(ValueError):
        config.profile_env_files("staging")                              # only local | cloud

    (tmp_path / ".env.cloud").write_text("STORAGE_BACKEND=s3\nSTORAGE_BUCKET=cloud-bucket\nLLM_PROVIDER=gemini\n")
    (tmp_path / ".env.local").write_text("STORAGE_BUCKET=local-bucket\n")
    monkeypatch.setenv("DOCUMIND_PROFILE", "cloud")
    monkeypatch.delenv("STORAGE_BACKEND", raising=False)
    monkeypatch.delenv("LLM_PROVIDER", raising=False)
    s = config.Settings(_env_file=config.profile_env_files())
    assert s.storage_bucket == "cloud-bucket" and s.storage_backend == "s3"  # nothing leaks from .env.local


def test_api_is_not_crawlable():
    from fastapi.testclient import TestClient

    from app.main import app

    c = TestClient(app)
    r = c.get("/robots.txt")
    assert r.status_code == 200 and "Disallow: /" in r.text
    assert c.get("/healthz").headers["X-Robots-Tag"] == "noindex, nofollow"


def test_queue_metrics_publish(monkeypatch):
    from app.worker import queue_metrics

    class FakeRedis:
        def llen(self, name):
            return {"ingest": 7, "llm": 2}[name]

    class FakeCloudWatch:
        def __init__(self):
            self.calls = []

        def put_metric_data(self, **kwargs):
            self.calls.append(kwargs)

    monkeypatch.setattr(queue_metrics, "get_redis", lambda: FakeRedis())
    cw = FakeCloudWatch()
    assert queue_metrics.publish_once(cw, ("ingest", "llm"), "dev") == {"ingest": 7, "llm": 2}
    data = cw.calls[0]["MetricData"]
    assert cw.calls[0]["Namespace"] == "DocuMind/Queues"
    assert {(d["Dimensions"][1]["Value"], d["Value"]) for d in data} == {("ingest", 7.0), ("llm", 2.0)}
    assert queue_metrics.start_publisher() is None  # disabled unless QUEUE_METRICS_ENABLED=true
