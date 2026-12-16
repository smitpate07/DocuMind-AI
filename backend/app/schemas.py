import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class DocumentOut(ORM):
    id: uuid.UUID
    filename: str
    ext: str
    size_bytes: int
    status: str
    error: str | None
    page_count: int | None
    chunk_count: int | None
    purpose: str
    expires_at: datetime | None
    embedding_model: str | None = None
    created_at: datetime
    updated_at: datetime


DocumentPurpose = Literal["library", "analysis"]


class UploadRejected(BaseModel):
    filename: str
    reason: str


class CollectionOut(BaseModel):
    id: uuid.UUID
    name: str
    created_at: datetime
    updated_at: datetime
    document_ids: list[uuid.UUID]


class CollectionCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    document_ids: list[uuid.UUID] = Field(default_factory=list, max_length=500)


class CollectionUpdate(BaseModel):
    name: str = Field(min_length=1, max_length=200)


class CollectionDocumentsAdd(BaseModel):
    document_ids: list[uuid.UUID] = Field(min_length=1, max_length=500)


class UploadResult(BaseModel):
    documents: list[DocumentOut]
    job_ids: dict[str, uuid.UUID]  # document id -> ingest job id
    duplicates: list[DocumentOut]
    rejected: list[UploadRejected]
    collection: CollectionOut | None = None  # created when 2+ workspace files are uploaded together


class PageOut(BaseModel):
    document_id: uuid.UUID
    page: int
    text: str


class JobOut(ORM):
    id: uuid.UUID
    kind: str
    status: str
    progress: int
    document_id: uuid.UUID | None
    review_id: uuid.UUID | None
    error: str | None
    created_at: datetime
    updated_at: datetime


class Citation(BaseModel):
    id: str  # "S1"
    document_id: uuid.UUID
    filename: str
    page: int
    snippet: str


class ChatRequest(BaseModel):
    question: str = Field(min_length=1, max_length=4000)
    conversation_id: uuid.UUID | None = None
    document_ids: list[uuid.UUID] | None = Field(default=None, max_length=50)
    collection_id: uuid.UUID | None = None  # search only this collection's documents (resolved server-side)
    top_k: int | None = Field(default=None, ge=1, le=12)


class ChatResponse(BaseModel):
    conversation_id: uuid.UUID
    message_id: uuid.UUID
    answer: str
    citations: list[Citation]
    grounded: bool


class MessageOut(ORM):
    id: uuid.UUID
    role: str
    content: str
    citations: list[dict[str, Any]]
    created_at: datetime


class ConversationOut(ORM):
    id: uuid.UUID
    title: str
    created_at: datetime
    updated_at: datetime
    collection_id: uuid.UUID | None = None  # None = searched all documents (or the collection was deleted)
    collection_name: str | None = None      # current name, or the name it had if deleted
    collection_deleted: bool = False


class ConversationDetail(ConversationOut):
    messages: list[MessageOut]


class ConversationUpdate(BaseModel):
    title: str = Field(min_length=1, max_length=200)


Workflow = Literal["chat", "analysis", "compare"]


class InstructionOut(BaseModel):
    workflow: Workflow
    text: str


class InstructionUpdate(BaseModel):
    text: str = Field(max_length=4000)


class AnalyzeRequest(BaseModel):
    document_id: uuid.UUID
    focus: str | None = Field(default=None, max_length=1000)
    revision_of: uuid.UUID | None = None


class CompareRequest(BaseModel):
    document_ids: list[uuid.UUID] = Field(min_length=2)
    focus: str | None = Field(default=None, max_length=1000)
    revision_of: uuid.UUID | None = None


class JobAccepted(BaseModel):
    job_id: uuid.UUID
    status: str


ReviewStatus = Literal["pending", "approved", "rejected", "changes_requested"]


class ReviewOut(ORM):
    id: uuid.UUID
    kind: str
    title: str
    document_ids: list[uuid.UUID]
    status: str
    content: dict[str, Any]
    reviewer_notes: str | None
    revision_of: uuid.UUID | None
    model: str
    created_at: datetime
    updated_at: datetime


class ReviewUpdate(BaseModel):
    status: Literal["approved", "rejected", "changes_requested"] | None = None
    reviewer_notes: str | None = Field(default=None, max_length=4000)
    content: dict[str, Any] | None = None  # reviewer edits
