"""Ask AI: conversations, scope and history around the LangGraph workflow in app/graphs/chat_graph.py.

The graph rewrites follow-ups, searches, grades the sources (retrying the search once), answers with [S#]
citations and keeps only citations that exist. This module saves the turns and turns the run into JSON or SSE.
"""

import json
import logging
import uuid
from collections.abc import Iterator
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import Collection, CollectionDocument, Conversation, Instruction, Message
from app.db.session import session_scope
from app.graphs.chat_graph import (  # noqa: F401  (format_sources/finalize_citations re-exported)
    CHAT_GRAPH,
    NO_EVIDENCE,
    ChatContext,
    ChatState,
    finalize_citations,
    format_sources,
)
from app.llm import prompts
from app.llm.keys import AIKeyRejected, AIKeyRequired, AIKeys
from app.llm.providers import chat_models_for
from app.schemas import ChatRequest

log = logging.getLogger(__name__)
HISTORY_TURNS = 6


class NotFound(LookupError):
    pass


def _instruction(db: Session, owner_id: str, workflow: str) -> str | None:
    row = db.get(Instruction, {"owner_id": owner_id, "workflow": workflow})
    return row.text if row else None


def _collection_document_ids(db: Session, collection_id: uuid.UUID) -> list[uuid.UUID]:
    return list(db.scalars(select(CollectionDocument.document_id)
                           .where(CollectionDocument.collection_id == collection_id)))


def _narrow(ids: list[uuid.UUID] | None, document_ids: list[uuid.UUID] | None) -> list[uuid.UUID] | None:
    if ids is None:
        return document_ids
    if document_ids is not None:
        wanted = set(document_ids)
        ids = [i for i in ids if i in wanted]
    return ids


def _conversation_and_scope(db: Session, owner_id: str,
                            req: ChatRequest) -> tuple[Conversation, list[uuid.UUID] | None]:
    """The conversation to use, and which documents to search (None = all ready workspace documents).

    A new chat takes its scope from the request and remembers it; a continued chat always uses the scope it was
    started with (if that collection was deleted, it falls back to all documents).
    """
    if req.conversation_id:
        conv = db.scalar(select(Conversation).where(Conversation.id == req.conversation_id,
                                                    Conversation.owner_id == owner_id))
        if conv is None:
            raise NotFound("Conversation not found")
        ids = _collection_document_ids(db, conv.collection_id) if conv.collection_id else None
        return conv, _narrow(ids, req.document_ids)

    collection = None
    if req.collection_id is not None:  # validate before creating anything
        collection = db.scalar(select(Collection).where(Collection.id == req.collection_id,
                                                        Collection.owner_id == owner_id))
        if collection is None:
            raise NotFound("Collection not found")
    ids = _collection_document_ids(db, collection.id) if collection else None
    conv = Conversation(owner_id=owner_id, title=req.question[:80],
                        collection_id=collection.id if collection else None,
                        collection_name=collection.name if collection else None)
    db.add(conv)
    db.flush()
    return conv, _narrow(ids, req.document_ids)


def start_turn(db: Session, owner_id: str, req: ChatRequest) -> tuple[uuid.UUID, ChatState]:
    """Find or create the conversation, save the user's question, and build the graph input."""
    conv, scope = _conversation_and_scope(db, owner_id, req)
    recent = db.scalars(select(Message).where(Message.conversation_id == conv.id)
                        .order_by(Message.created_at.desc()).limit(HISTORY_TURNS)).all()
    history = [{"role": m.role, "content": m.content} for m in reversed(recent)]
    system = prompts.with_user_instructions(prompts.CHAT_SYSTEM, _instruction(db, owner_id, "chat"))
    db.add(Message(conversation_id=conv.id, role="user", content=req.question))
    conv.updated_at = datetime.now(UTC)
    db.flush()
    state: ChatState = {"question": req.question, "history": history, "scope": scope, "top_k": req.top_k,
                        "system": system}
    return conv.id, state


def _save_answer(conversation_id: uuid.UUID, answer: str, citations: list[dict]) -> uuid.UUID:
    with session_scope() as db:
        msg = Message(conversation_id=conversation_id, role="assistant", content=answer, citations=citations)
        db.add(msg)
        conv = db.get(Conversation, conversation_id)
        if conv is not None:
            conv.updated_at = datetime.now(UTC)
        db.flush()
        return msg.id


def answer(db: Session, owner_id: str, req: ChatRequest, keys: AIKeys | None = None) -> dict:
    models = chat_models_for(keys)  # a missing key fails before anything is saved
    conversation_id, state = start_turn(db, owner_id, req)
    db.commit()  # persist the user turn even if the model call fails
    result = CHAT_GRAPH.invoke(state, context=ChatContext(models=models, keys=keys, owner_id=owner_id))
    message_id = _save_answer(conversation_id, result["answer"], result["citations"])
    return {"conversation_id": conversation_id, "message_id": message_id, "answer": result["answer"],
            "citations": result["citations"], "grounded": result["grounded"]}


def _sse(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data, default=str)}\n\n"


def stream_answer(owner_id: str, req: ChatRequest, keys: AIKeys | None = None) -> Iterator[str]:
    """Server-Sent Events: step* -> meta -> token* -> done | error. Uses its own DB sessions (outlives the request).

    step   progress of the graph: rewriting, searching, grading, refining, answering
    meta   the conversation and the sources the answer may cite (sent once, before the first token)
    token  answer text as the model writes it
    done   the final answer with verified citations
    """
    try:
        models = chat_models_for(keys)
        with session_scope() as db:
            conversation_id, state = start_turn(db, owner_id, req)
    except NotFound as exc:
        yield _sse("error", {"message": str(exc)})
        return
    except (AIKeyRequired, AIKeyRejected) as exc:  # the website opens the key dialog on code "ai_key"
        yield _sse("error", {"message": str(exc), "code": "ai_key"})
        return
    except Exception:
        log.exception("chat preparation failed")
        yield _sse("error", {"message": "Could not search your documents right now. Please try again."})
        return

    final: dict = {}
    streamed = False
    try:
        for chunk in CHAT_GRAPH.stream(state, context=ChatContext(models=models, keys=keys, owner_id=owner_id),
                                       stream_mode=["custom", "messages", "updates"], version="v2"):
            kind, data = chunk["type"], chunk["data"]
            if kind == "custom":
                if data.get("step") == "answering":
                    yield _sse("meta", {"conversation_id": conversation_id, "sources": data.get("sources", [])})
                else:
                    yield _sse("step", data)
            elif kind == "messages":
                message, metadata = data
                if metadata.get("langgraph_node") == "generate" and message.text:
                    streamed = True
                    yield _sse("token", {"text": message.text})
            elif kind == "updates":
                for node, update in data.items():
                    if node == "no_evidence" or (node == "generate" and not streamed):
                        yield _sse("token", {"text": update["answer"]})  # not streamed token by token
                    if node in ("verify", "no_evidence"):
                        final = update
    except (AIKeyRequired, AIKeyRejected) as exc:
        yield _sse("error", {"message": str(exc), "code": "ai_key"})
        return
    except Exception:
        log.exception("chat graph failed")
        yield _sse("error", {"message": "The AI model is unavailable right now. Please try again."})
        return

    message_id = _save_answer(conversation_id, final["answer"], final["citations"])
    yield _sse("done", {"message_id": message_id, "answer": final["answer"], "citations": final["citations"],
                        "grounded": final["grounded"]})
