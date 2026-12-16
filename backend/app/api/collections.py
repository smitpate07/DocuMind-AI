import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.api.deps import owned_or_404
from app.core.security import CurrentUser, get_current_user
from app.db.models import Collection, CollectionDocument, Document
from app.db.session import get_db
from app.schemas import CollectionCreate, CollectionDocumentsAdd, CollectionOut, CollectionUpdate
from app.services import collections as svc

router = APIRouter(prefix="/collections", tags=["collections"])


def _out(collection: Collection, document_ids: list[uuid.UUID]) -> CollectionOut:
    return CollectionOut(id=collection.id, name=collection.name, created_at=collection.created_at,
                         updated_at=collection.updated_at, document_ids=document_ids)


@router.get("", response_model=list[CollectionOut])
def list_collections(user: CurrentUser = Depends(get_current_user), db: Session = Depends(get_db)):
    member_map = svc.members(db, user.id)
    rows = db.scalars(select(Collection).where(Collection.owner_id == user.id)
                      .order_by(Collection.created_at.desc()).limit(500))
    return [_out(c, member_map.get(c.id, [])) for c in rows]


@router.post("", response_model=CollectionOut, status_code=status.HTTP_201_CREATED)
def create_collection(body: CollectionCreate, user: CurrentUser = Depends(get_current_user),
                      db: Session = Depends(get_db)):
    collection = svc.create(db, user.id, body.name, body.document_ids)
    return _out(collection, svc.members(db, user.id).get(collection.id, []))


@router.put("/{collection_id}", response_model=CollectionOut)
def rename_collection(collection_id: uuid.UUID, body: CollectionUpdate,
                      user: CurrentUser = Depends(get_current_user), db: Session = Depends(get_db)):
    collection = owned_or_404(db, Collection, collection_id, user.id, "Collection")
    collection.name = body.name.strip()
    db.flush()
    return _out(collection, svc.members(db, user.id).get(collection.id, []))


@router.delete("/{collection_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_collection(collection_id: uuid.UUID,
                      delete_documents: bool = Query(False, description="also delete its documents everywhere"),
                      user: CurrentUser = Depends(get_current_user), db: Session = Depends(get_db)):
    """Default: ungroup (documents stay). delete_documents=true: delete the documents too, which also removes
    them from any other collection they were in."""
    collection = owned_or_404(db, Collection, collection_id, user.id, "Collection")
    docs = []
    if delete_documents:
        docs = list(db.scalars(select(Document).join(CollectionDocument, CollectionDocument.document_id == Document.id)
                               .where(CollectionDocument.collection_id == collection.id,
                                      Document.owner_id == user.id)))
    db.delete(collection)
    db.flush()
    if docs:
        svc.delete_documents(db, docs)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{collection_id}/documents", response_model=CollectionOut)
def add_to_collection(collection_id: uuid.UUID, body: CollectionDocumentsAdd,
                      user: CurrentUser = Depends(get_current_user), db: Session = Depends(get_db)):
    collection = owned_or_404(db, Collection, collection_id, user.id, "Collection")
    if not svc.owned_library_ids(db, user.id, body.document_ids):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Document not found")
    svc.add_documents(db, collection, body.document_ids)
    db.flush()
    return _out(collection, svc.members(db, user.id).get(collection.id, []))


@router.delete("/{collection_id}/documents/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_from_collection(collection_id: uuid.UUID, document_id: uuid.UUID,
                           user: CurrentUser = Depends(get_current_user), db: Session = Depends(get_db)):
    """Removes the document from this collection only (the document is kept)."""
    owned_or_404(db, Collection, collection_id, user.id, "Collection")
    db.execute(delete(CollectionDocument).where(CollectionDocument.collection_id == collection_id,
                                                CollectionDocument.document_id == document_id))
    svc.prune_empty(db, user.id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
