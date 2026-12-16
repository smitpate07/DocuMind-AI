"""Document ingestion: upload validation (API side) and parse -> chunk -> embed -> index (worker side)."""

import hashlib
import logging
import re
import unicodedata
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.db.models import Chunk, Document, Job
from app.db.session import session_scope
from app.llm.keys import AIKeys, embedding_id_for
from app.llm.providers import embedder_for
from app.rag.chunking import chunk_pages
from app.rag.parsing import SUPPORTED, ParseError, parse, sniff_ok
from app.storage import get_storage

log = logging.getLogger(__name__)
_UNSAFE = re.compile(r"[^A-Za-z0-9._ -]+")


class UploadError(ValueError):
    pass


@dataclass
class ValidatedUpload:
    filename: str
    ext: str
    data: bytes
    sha256: str


def safe_filename(name: str) -> str:
    name = unicodedata.normalize("NFKC", name).replace("\\", "/").split("/")[-1].strip()
    name = _UNSAFE.sub("_", name).strip("._ ") or "document"
    return name[:200]


def validate_upload(filename: str | None, data: bytes) -> ValidatedUpload:
    s = get_settings()
    name = safe_filename(filename or "")
    ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
    if ext not in SUPPORTED:
        raise UploadError("Only PDF, DOCX and TXT files are supported")
    if not data:
        raise UploadError("The file is empty")
    if len(data) > s.max_upload_bytes:
        raise UploadError(f"The file is larger than {s.max_upload_mb} MB")
    if not sniff_ok(ext, data[:8192]):
        raise UploadError(f"The file content does not look like a .{ext} file")
    return ValidatedUpload(name, ext, data, hashlib.sha256(data).hexdigest())


def store_upload(db: Session, owner_id: str, upload: ValidatedUpload,
                 purpose: str = "library") -> tuple[Document, Job | None]:
    """Persist the file and create a queued ingest job. Returns (existing_doc, None) for duplicates.

    purpose 'analysis' = uploaded only for Analyze/Compare: parsed but not indexed, hidden from the document
    list, deleted after ANALYSIS_UPLOAD_RETENTION_HOURS. Uploading an analysis-only file again as a normal
    document promotes it (it gets indexed and kept).
    """
    existing = db.scalar(select(Document).where(Document.owner_id == owner_id,
                                                Document.sha256 == upload.sha256))
    if existing is not None:
        if purpose == "library" and existing.purpose == "analysis":
            existing.purpose, existing.expires_at = "library", None
            existing.status, existing.error = "queued", None
            job = Job(owner_id=owner_id, kind="ingest", status="queued", document_id=existing.id)
            db.add(job)
            db.flush()
            return existing, job
        if existing.purpose == "analysis":
            existing.expires_at = _expiry()  # used again: keep it for another retention period
        return existing, None
    doc_id = uuid.uuid4()
    prefix = "analysis" if purpose == "analysis" else "documents"  # separate prefix for bucket expiry rules
    key = f"{prefix}/{owner_id}/{doc_id}/{upload.filename}"
    get_storage().put(key, upload.data, SUPPORTED[upload.ext])
    doc = Document(id=doc_id, owner_id=owner_id, filename=upload.filename, ext=upload.ext,
                   content_type=SUPPORTED[upload.ext], size_bytes=len(upload.data), sha256=upload.sha256,
                   storage_key=key, status="queued", purpose=purpose,
                   expires_at=_expiry() if purpose == "analysis" else None)
    job = Job(owner_id=owner_id, kind="ingest", status="queued", document_id=doc_id)
    db.add_all([doc, job])
    db.flush()
    return doc, job


def _expiry() -> datetime:
    return datetime.now(UTC) + timedelta(hours=get_settings().analysis_upload_retention_hours)


def purge_expired(db: Session, owner_id: str) -> int:
    """Delete this user's expired analysis-only uploads (rows + stored files). Returns how many."""
    expired = db.scalars(select(Document).where(Document.owner_id == owner_id, Document.purpose == "analysis",
                                                Document.expires_at < datetime.now(UTC))).all()
    for doc in expired:
        try:
            get_storage().delete(doc.storage_key)
        except Exception:  # a bucket lifecycle rule on the analysis/ prefix is the backstop
            log.warning("failed to delete expired upload", extra={"document_id": str(doc.id)}, exc_info=True)
        db.delete(doc)
    if expired:
        db.flush()
    return len(expired)


def _set(job_id: uuid.UUID, **fields) -> None:
    with session_scope() as db:
        job = db.get(Job, job_id)
        if job is None:
            return
        for k, v in fields.items():
            setattr(job, k, v)


def run_ingestion(job_id: uuid.UUID, keys: AIKeys | None = None) -> None:
    """Idempotent: re-running replaces the document's chunks, so Celery redelivery is safe."""
    s = get_settings()
    with session_scope() as db:
        job = db.get(Job, job_id)
        if job is None or job.document_id is None:
            log.warning("ingest job not found", extra={"task_id": str(job_id)})
            return
        doc = db.get(Document, job.document_id)
        if doc is None:
            job.status, job.error = "failed", "Document was deleted"
            return
        job.status, job.progress, doc.status = "running", 5, "processing"
        doc_id, owner_id, key, ext, purpose = doc.id, doc.owner_id, doc.storage_key, doc.ext, doc.purpose

    try:
        pages = parse(ext, get_storage().get(key))
        _set(job_id, progress=25)
        if purpose == "analysis":  # read-only use: no chunks, no embeddings
            chunks, vectors = [], []
        else:
            chunks = chunk_pages(pages, s.chunk_size, s.chunk_overlap)
            vectors = embedder_for(keys).embed_documents([c.text for c in chunks])
        _set(job_id, progress=85)
    except ParseError as exc:
        _fail(job_id, doc_id, str(exc))
        return

    with session_scope() as db:
        doc = db.get(Document, doc_id)
        if doc is None:  # deleted while processing
            return
        db.execute(delete(Chunk).where(Chunk.document_id == doc_id))
        db.add_all(Chunk(document_id=doc_id, owner_id=owner_id, page=c.page, chunk_index=c.index,
                         content=c.text, embedding=v) for c, v in zip(chunks, vectors, strict=True))
        doc.status, doc.error = "ready", None
        doc.page_count, doc.chunk_count = len(pages), len(chunks)
        doc.embedding_model = embedding_id_for(keys) if chunks else None
        doc.char_count = sum(len(p.text) for p in pages)
        job = db.get(Job, job_id)
        if job is not None:
            job.status, job.progress, job.error = "succeeded", 100, None
    log.info("document indexed", extra={"document_id": str(doc_id), "task_id": str(job_id)})


def _fail(job_id: uuid.UUID, doc_id: uuid.UUID, message: str) -> None:
    with session_scope() as db:
        doc = db.get(Document, doc_id)
        if doc is not None:
            doc.status, doc.error = "failed", message
        job = db.get(Job, job_id)
        if job is not None:
            job.status, job.error = "failed", message


def mark_failed(job_id: uuid.UUID, message: str) -> None:
    """Called by the task wrapper when retries are exhausted."""
    with session_scope() as db:
        job = db.get(Job, job_id)
        doc_id = job.document_id if job else None
    if doc_id is not None:
        _fail(job_id, doc_id, message)
    else:
        _set(job_id, status="failed", error=message)
