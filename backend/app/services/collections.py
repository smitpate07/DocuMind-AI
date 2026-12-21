"""Collections: named groups of workspace documents. Each file keeps its own chunks and citations; a collection
only groups them. Uploading 2+ files at once creates one automatically."""

import logging
import uuid
from datetime import UTC, datetime

from sqlalchemy import delete, exists, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.db.models import Collection, CollectionDocument, Document
from app.storage import get_storage

log = logging.getLogger(__name__)


def auto_name(when: datetime | None = None) -> str:
    when = when or datetime.now(UTC)
    return f"Upload · {when:%b %d, %H:%M} UTC"


def owned_library_ids(db: Session, owner_id: str, ids: list[uuid.UUID]) -> list[uuid.UUID]:
    """The subset of ids that are this user's workspace documents (analysis-only uploads are never grouped)."""
    if not ids:
        return []
    found = set(db.scalars(select(Document.id).where(Document.owner_id == owner_id, Document.id.in_(ids),
                                                     Document.purpose == "library")))
    return [i for i in dict.fromkeys(ids) if i in found]


def add_documents(db: Session, collection: Collection, document_ids: list[uuid.UUID]) -> None:
    ids = owned_library_ids(db, collection.owner_id, document_ids)
    if ids:
        db.execute(insert(CollectionDocument).values([{"collection_id": collection.id, "document_id": i}
                                                      for i in ids]).on_conflict_do_nothing())
        collection.updated_at = datetime.now(UTC)


def create(db: Session, owner_id: str, name: str, document_ids: list[uuid.UUID]) -> Collection:
    collection = Collection(owner_id=owner_id, name=name.strip()[:200] or auto_name())
    db.add(collection)
    db.flush()
    add_documents(db, collection, document_ids)
    db.flush()
    return collection


def prune_empty(db: Session, owner_id: str) -> None:
    """Collections disappear once their last document is removed or deleted."""
    has_member = exists().where(CollectionDocument.collection_id == Collection.id)
    db.execute(delete(Collection).where(Collection.owner_id == owner_id, ~has_member)
               .execution_options(synchronize_session=False))


def members(db: Session, owner_id: str) -> dict[uuid.UUID, list[uuid.UUID]]:
    rows = db.execute(select(CollectionDocument.collection_id, CollectionDocument.document_id)
                      .join(Collection, Collection.id == CollectionDocument.collection_id)
                      .where(Collection.owner_id == owner_id)
                      .order_by(CollectionDocument.added_at)).all()
    out: dict[uuid.UUID, list[uuid.UUID]] = {}
    for collection_id, document_id in rows:
        out.setdefault(collection_id, []).append(document_id)
    return out


def delete_documents(db: Session, docs: list[Document]) -> None:
    """Delete documents (their chunks/vectors cascade in Postgres), then their stored files after commit."""
    keys = [d.storage_key for d in docs]
    owners = {d.owner_id for d in docs}
    for doc in docs:
        db.delete(doc)
    db.flush()
    for owner in owners:
        prune_empty(db, owner)
    db.commit()
    for key in keys:
        try:
            get_storage().delete(key)
        except Exception:  # an orphaned object is harmless; a bucket lifecycle rule can sweep it
            log.warning("failed to delete stored object", extra={"path": key}, exc_info=True)
