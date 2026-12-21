import logging
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import enqueue, optional_ai_keys, owned_or_404
from app.core import ratelimit
from app.core.config import Settings, get_settings
from app.core.security import CurrentUser, get_current_user
from app.db.models import Chunk, Document, Job
from app.db.session import get_db
from app.llm.keys import AIKeyRequired, AIKeys, embedding_id_for
from app.schemas import CollectionOut, DocumentOut, DocumentPurpose, PageOut, UploadRejected, UploadResult
from app.services import collections
from app.services.ingestion import UploadError, purge_expired, store_upload, validate_upload
from app.worker.tasks import ingest_document

log = logging.getLogger(__name__)
router = APIRouter(prefix="/documents", tags=["documents"])


@router.post("", response_model=UploadResult, status_code=status.HTTP_202_ACCEPTED)
def upload_documents(files: list[UploadFile] = File(...),
                     purpose: DocumentPurpose = Query("library", description="analysis = only for Analyze/Compare: "
                                                      "not indexed, not listed, deleted after the retention period"),
                     collection_name: str | None = Query(None, max_length=200, description="name for the collection "
                                                         "made when 2+ files are uploaded (default: date/time)"),
                     user: CurrentUser = Depends(get_current_user),
                     db: Session = Depends(get_db), settings: Settings = Depends(get_settings),
                     keys: AIKeys | None = Depends(optional_ai_keys)):
    # Workspace documents are indexed with the user's embedding model, so they need the key;
    # analysis-only uploads are only read, so they don't.
    if purpose == "library":
        _require_keys(keys, settings)
    ratelimit.enforce("upload", user.id, settings.rate_limit_upload_per_minute)
    purge_expired(db, user.id)
    if len(files) > settings.max_files_per_request:
        raise HTTPException(status.HTTP_400_BAD_REQUEST,
                            f"Upload at most {settings.max_files_per_request} files at a time")
    created, duplicates, rejected, job_ids = [], [], [], {}
    for f in files:
        data = f.file.read(settings.max_upload_bytes + 1)
        try:
            upload = validate_upload(f.filename, data)
        except UploadError as exc:
            rejected.append(UploadRejected(filename=f.filename or "file", reason=str(exc)))
            continue
        doc, job = store_upload(db, user.id, upload, purpose)
        if job is None:
            duplicates.append(doc)
        else:
            created.append(doc)
            job_ids[str(doc.id)] = job.id
    # Files uploaded together are grouped: 2+ workspace files -> one new collection (each keeps its own index).
    group = None
    batch = [d.id for d in created + duplicates if d.purpose == "library"]
    if purpose == "library" and len(set(batch)) >= 2:
        coll = collections.create(db, user.id, collection_name or collections.auto_name(), batch)
        group = CollectionOut(id=coll.id, name=coll.name, created_at=coll.created_at, updated_at=coll.updated_at,
                              document_ids=collections.members(db, user.id).get(coll.id, []))
    db.commit()
    enqueue(ingest_document, list(job_ids.values()), keys)
    return UploadResult(documents=[DocumentOut.model_validate(d) for d in created], job_ids=job_ids,
                        duplicates=[DocumentOut.model_validate(d) for d in duplicates], rejected=rejected,
                        collection=group)


def _require_keys(keys: AIKeys | None, settings: Settings) -> None:
    if keys is None and settings.ai_keys_mode == "user":
        raise AIKeyRequired("Add your AI provider and API key in Profile → AI provider & key.")


def _needs_reindex(owner_id: str, keys: AIKeys | None):
    """Ready workspace documents indexed with a different embedding model than the caller's current one."""
    current = embedding_id_for(keys)
    return select(Document).where(Document.owner_id == owner_id, Document.purpose == "library",
                                  Document.status == "ready",
                                  (Document.embedding_model.is_(None)) | (Document.embedding_model != current))


@router.post("/reindex", status_code=status.HTTP_202_ACCEPTED)
def reindex_documents(user: CurrentUser = Depends(get_current_user), db: Session = Depends(get_db),
                      settings: Settings = Depends(get_settings), keys: AIKeys | None = Depends(optional_ai_keys)):
    """Re-index every workspace document that was indexed with another embedding model (after a provider switch)."""
    _require_keys(keys, settings)
    jobs = []
    for doc in db.scalars(_needs_reindex(user.id, keys)):
        doc.status, doc.error = "queued", None
        job = Job(owner_id=user.id, kind="ingest", status="queued", document_id=doc.id)
        db.add(job)
        jobs.append(job)
    db.commit()
    enqueue(ingest_document, [j.id for j in jobs], keys)
    return {"queued": len(jobs)}


@router.get("", response_model=list[DocumentOut])
def list_documents(purpose: Literal["library", "analysis", "all"] = "library",
                   user: CurrentUser = Depends(get_current_user), db: Session = Depends(get_db)):
    """Workspace documents by default; `purpose=analysis` lists the analysis-only uploads."""
    if purge_expired(db, user.id):
        db.commit()
    stmt = select(Document).where(Document.owner_id == user.id)
    if purpose != "all":
        stmt = stmt.where(Document.purpose == purpose)
    return db.scalars(stmt.order_by(Document.created_at.desc()).limit(500)).all()


@router.get("/{document_id}", response_model=DocumentOut)
def get_document(document_id: uuid.UUID, user: CurrentUser = Depends(get_current_user),
                 db: Session = Depends(get_db)):
    return owned_or_404(db, Document, document_id, user.id, "Document")


@router.post("/{document_id}/reprocess", status_code=status.HTTP_202_ACCEPTED)
def reprocess_document(document_id: uuid.UUID, user: CurrentUser = Depends(get_current_user),
                       db: Session = Depends(get_db), settings: Settings = Depends(get_settings),
                       keys: AIKeys | None = Depends(optional_ai_keys)):
    doc = owned_or_404(db, Document, document_id, user.id, "Document")
    if doc.purpose == "library":
        _require_keys(keys, settings)
    if doc.status in ("queued", "processing"):
        raise HTTPException(status.HTTP_409_CONFLICT, "Document is already being processed")
    doc.status, doc.error = "queued", None
    job = Job(owner_id=user.id, kind="ingest", status="queued", document_id=doc.id)
    db.add(job)
    db.commit()
    enqueue(ingest_document, [job.id], keys)
    return {"job_id": job.id, "status": "queued"}


@router.delete("/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_document(document_id: uuid.UUID, user: CurrentUser = Depends(get_current_user),
                    db: Session = Depends(get_db)):
    doc = owned_or_404(db, Document, document_id, user.id, "Document")
    # Chunks/vectors and collection memberships cascade in the database; empty collections are removed.
    collections.delete_documents(db, [doc])
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/{document_id}/pages/{page}", response_model=PageOut)
def get_page(document_id: uuid.UUID, page: int, user: CurrentUser = Depends(get_current_user),
             db: Session = Depends(get_db)):
    """Text of one page (from indexed chunks), used to show a citation in context."""
    owned_or_404(db, Document, document_id, user.id, "Document")
    pieces = db.scalars(select(Chunk.content).where(Chunk.document_id == document_id, Chunk.page == page)
                        .order_by(Chunk.chunk_index)).all()
    if not pieces:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Page not found")
    return PageOut(document_id=document_id, page=page, text="\n…\n".join(pieces))
