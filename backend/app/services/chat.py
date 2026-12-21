"""Grounded Q&A: rewrite follow-ups, retrieve, answer with [S#] citations, keep only citations that exist."""

import json
import logging
import re
import uuid
from collections.abc import Iterator
from dataclasses import dataclass, field
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import Collection, CollectionDocument, Conversation, Instruction, Message
from app.db.session import session_scope
from app.llm import prompts
from app.llm.keys import AIKeyRejected, AIKeyRequired, AIKeys
from app.llm.providers import chat_model_for
from app.rag.retrieval import Retrieved, search
from app.schemas import ChatRequest

log = logging.getLogger(__name__)
NO_EVIDENCE = ("I couldn't find anything about this in your documents. Try rephrasing the question, "
               "or upload a document that covers it.")
_CITE = re.compile(r"\[S(\d+)\]")
HISTORY_TURNS = 6


class NotFound(LookupError):
    pass


@dataclass
class Prepared:
    conversation_id: uuid.UUID
    history: list[dict[str, str]]
    sources: list[Retrieved]
    system: str
    prompt: str
    citations_by_id: dict[str, dict] = field(default_factory=dict)


def _instruction(db: Session, owner_id: str, workflow: str) -> str | None:
    row = db.get(Instruction, {"owner_id": owner_id, "workflow": workflow})
    return row.text if row else None


def format_sources(sources: list[Retrieved]) -> str:
    blocks = [f"[S{i}] {s.filename}, page {s.page}\n{s.content}" for i, s in enumerate(sources, start=1)]
    return "SOURCES:\n\n" + "\n\n".join(blocks)


def finalize_citations(answer: str, citations_by_id: dict[str, dict]) -> tuple[str, list[dict]]:
    """Drop citation markers that don't refer to a provided source; return citations in order of use."""
    used: list[str] = []

    def keep(match: re.Match) -> str:
        cid = f"S{match.group(1)}"
        if cid in citations_by_id:
            if cid not in used:
                used.append(cid)
            return match.group(0)
        return ""

    cleaned = _CITE.sub(keep, answer).strip()
    return cleaned, [citations_by_id[c] for c in used]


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


def prepare(db: Session, owner_id: str, req: ChatRequest, keys: AIKeys | None = None) -> Prepared:
    conv, scope = _conversation_and_scope(db, owner_id, req)
    recent = db.scalars(select(Message).where(Message.conversation_id == conv.id)
                        .order_by(Message.created_at.desc()).limit(HISTORY_TURNS)).all()
    history = [{"role": m.role, "content": m.content} for m in reversed(recent)]

    query = req.question
    if history:
        transcript = "\n".join(f"{m['role']}: {m['content'][:1000]}" for m in history)
        try:
            query = chat_model_for(keys).complete(
                prompts.REWRITE_SYSTEM,
                [{"role": "user", "content": f"Conversation:\n{transcript}\n\nFollow-up question: {req.question}"}],
                fast=True).strip() or req.question
        except (AIKeyRequired, AIKeyRejected):
            raise
        except Exception:
            log.warning("query rewrite failed; using original question", exc_info=True)

    sources = search(db, owner_id, query, document_ids=scope, top_k=req.top_k, keys=keys)
    citations = {f"S{i}": {"id": f"S{i}", "document_id": str(s.document_id), "filename": s.filename,
                           "page": s.page, "snippet": s.content[:300]}
                 for i, s in enumerate(sources, start=1)}
    system = prompts.with_user_instructions(prompts.CHAT_SYSTEM, _instruction(db, owner_id, "chat"))
    prompt = f"{format_sources(sources)}\n\nQUESTION: {req.question}"
    db.add(Message(conversation_id=conv.id, role="user", content=req.question))
    conv.updated_at = datetime.now(UTC)
    db.flush()
    return Prepared(conv.id, history, sources, system, prompt, citations)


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
    prep = prepare(db, owner_id, req, keys)
    db.commit()  # persist the user turn even if the model call fails
    if not prep.sources:
        text, citations = NO_EVIDENCE, []
    else:
        raw = chat_model_for(keys).complete(prep.system, [*prep.history, {"role": "user", "content": prep.prompt}])
        text, citations = finalize_citations(raw, prep.citations_by_id)
    message_id = _save_answer(prep.conversation_id, text, citations)
    return {"conversation_id": prep.conversation_id, "message_id": message_id, "answer": text,
            "citations": citations, "grounded": bool(citations)}


def _sse(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data, default=str)}\n\n"


def stream_answer(owner_id: str, req: ChatRequest, keys: AIKeys | None = None) -> Iterator[str]:
    """Server-Sent Events: meta -> token* -> done | error. Uses its own DB session (outlives the request)."""
    try:
        with session_scope() as db:
            prep = prepare(db, owner_id, req, keys)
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

    yield _sse("meta", {"conversation_id": prep.conversation_id,
                        "sources": list(prep.citations_by_id.values())})
    if not prep.sources:
        text = NO_EVIDENCE
        yield _sse("token", {"text": text})
    else:
        parts: list[str] = []
        try:
            for piece in chat_model_for(keys).stream(prep.system,
                                                 [*prep.history, {"role": "user", "content": prep.prompt}]):
                parts.append(piece)
                yield _sse("token", {"text": piece})
        except (AIKeyRequired, AIKeyRejected) as exc:
            yield _sse("error", {"message": str(exc), "code": "ai_key"})
            return
        except Exception:
            log.exception("chat stream failed")
            yield _sse("error", {"message": "The AI model is unavailable right now. Please try again."})
            return
        text = "".join(parts)
    cleaned, citations = finalize_citations(text, prep.citations_by_id)
    message_id = _save_answer(prep.conversation_id, cleaned, citations)
    yield _sse("done", {"message_id": message_id, "answer": cleaned, "citations": citations,
                        "grounded": bool(citations)})
