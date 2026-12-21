import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from fastapi.responses import StreamingResponse
from sqlalchemy import exists, or_, select, update
from sqlalchemy.orm import Session, selectinload

from app.api.deps import ai_keys, owned_or_404
from app.core import ratelimit
from app.core.config import Settings, get_settings
from app.core.security import CurrentUser, get_current_user
from app.db.models import Collection, Conversation, Message
from app.db.session import get_db
from app.llm.keys import AIKeys
from app.llm.providers import ProviderError
from app.schemas import ChatRequest, ChatResponse, ConversationDetail, ConversationOut, ConversationUpdate
from app.services import chat as chat_service

router = APIRouter(tags=["chat"])


@router.post("/chat", response_model=ChatResponse)
def ask(req: ChatRequest, user: CurrentUser = Depends(get_current_user), db: Session = Depends(get_db),
        settings: Settings = Depends(get_settings), keys: AIKeys | None = Depends(ai_keys)):
    ratelimit.enforce("chat", user.id, settings.rate_limit_chat_per_minute)
    try:
        return chat_service.answer(db, user.id, req, keys)
    except chat_service.NotFound as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, str(exc)) from exc
    except ProviderError as exc:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(exc)) from exc


@router.post("/chat/stream")
def ask_stream(req: ChatRequest, user: CurrentUser = Depends(get_current_user),
               settings: Settings = Depends(get_settings), keys: AIKeys | None = Depends(ai_keys)):
    """Server-Sent Events. Events: meta, token, done, error."""
    ratelimit.enforce("chat", user.id, settings.rate_limit_chat_per_minute)
    return StreamingResponse(chat_service.stream_answer(user.id, req, keys), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


def _scope_fields(conv: Conversation, live_name: str | None) -> dict:
    """Scope as the client should show it: the collection's current name, or the name it had if deleted."""
    deleted = conv.collection_id is None and conv.collection_name is not None
    return {"collection_id": conv.collection_id, "collection_name": live_name or conv.collection_name,
            "collection_deleted": deleted}


@router.get("/conversations", response_model=list[ConversationOut])
def list_conversations(q: str | None = Query(None, max_length=200, description="search titles and messages"),
                       user: CurrentUser = Depends(get_current_user), db: Session = Depends(get_db)):
    """Newest activity first. `q` matches the title or any question/answer text (case-insensitive)."""
    stmt = (select(Conversation, Collection.name)
            .outerjoin(Collection, Collection.id == Conversation.collection_id)
            .where(Conversation.owner_id == user.id))
    if q and q.strip():
        pattern = f"%{q.strip().replace('%', r'\%').replace('_', r'\_')}%"
        in_messages = exists().where(Message.conversation_id == Conversation.id, Message.content.ilike(pattern))
        stmt = stmt.where(or_(Conversation.title.ilike(pattern), in_messages))
    rows = db.execute(stmt.order_by(Conversation.updated_at.desc()).limit(200)).all()
    return [ConversationOut.model_validate(conv).model_copy(update=_scope_fields(conv, name)) for conv, name in rows]


@router.get("/conversations/{conversation_id}", response_model=ConversationDetail)
def get_conversation(conversation_id: uuid.UUID, user: CurrentUser = Depends(get_current_user),
                     db: Session = Depends(get_db)):
    conv = db.scalar(select(Conversation).options(selectinload(Conversation.messages))
                     .where(Conversation.id == conversation_id, Conversation.owner_id == user.id))
    if conv is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Conversation not found")
    live = db.get(Collection, conv.collection_id).name if conv.collection_id else None
    return ConversationDetail.model_validate(conv).model_copy(update=_scope_fields(conv, live))


@router.put("/conversations/{conversation_id}", response_model=ConversationOut)
def rename_conversation(conversation_id: uuid.UUID, body: ConversationUpdate,
                        user: CurrentUser = Depends(get_current_user), db: Session = Depends(get_db)):
    conv = owned_or_404(db, Conversation, conversation_id, user.id, "Conversation")
    # Keep updated_at as it was: history is ordered by the last message, and a rename isn't one.
    db.execute(update(Conversation).where(Conversation.id == conv.id)
               .values(title=body.title.strip(), updated_at=Conversation.updated_at))
    db.refresh(conv)
    live = db.get(Collection, conv.collection_id).name if conv.collection_id else None
    return ConversationOut.model_validate(conv).model_copy(update=_scope_fields(conv, live))


@router.delete("/conversations/{conversation_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_conversation(conversation_id: uuid.UUID, user: CurrentUser = Depends(get_current_user),
                        db: Session = Depends(get_db)):
    db.delete(owned_or_404(db, Conversation, conversation_id, user.id, "Conversation"))
    return Response(status_code=status.HTTP_204_NO_CONTENT)
