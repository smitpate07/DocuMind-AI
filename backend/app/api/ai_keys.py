"""Check a user's own AI key and report what it means for their documents. Nothing here is ever stored."""

import logging

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import ai_keys
from app.core import ratelimit
from app.core.config import Settings, get_settings
from app.core.security import CurrentUser, get_current_user
from app.db.models import Document
from app.db.session import get_db
from app.llm import keys as keys_mod
from app.llm.keys import AIKeys
from app.llm.providers import ProviderError, validate

router = APIRouter(prefix="/ai-keys", tags=["ai keys"])
log = logging.getLogger(__name__)


class KeyCheck(BaseModel):
    provider: str = Field(description="gemini | openai | groq")
    api_key: str = Field(min_length=1, max_length=512)
    hf_token: str | None = Field(default=None, max_length=512, description="Hugging Face token (groq only)")

    def __repr__(self) -> str:  # never print keys
        return f"KeyCheck(provider={self.provider!r}, api_key=****)"


@router.post("/check")
def check_key(body: KeyCheck, user: CurrentUser = Depends(get_current_user),
              settings: Settings = Depends(get_settings)):
    """Make one small test call with the key. The key is used for this check only and is not stored."""
    ratelimit.enforce("key_check", user.id, 10)
    candidate = keys_mod.parse(body.provider, body.api_key, body.hf_token)
    try:
        validate(candidate)
    except (keys_mod.AIKeyRejected, keys_mod.AIKeyRequired):
        raise  # clear, key-free messages (400 / 428)
    except ProviderError as exc:
        detail = f"Couldn't check the key with the provider: {exc}"
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, detail) from None
    except Exception:  # SDK/network errors: don't echo their text (it could include request details)
        log.warning("key check failed for provider %s", candidate.provider)
        raise HTTPException(status.HTTP_502_BAD_GATEWAY,
                            "Couldn't check the key with the provider right now. Please try again.") from None
    return {"ok": True, "provider": candidate.provider, "embedding_model": candidate.embedding_id}


@router.get("/status")
def key_status(user: CurrentUser = Depends(get_current_user), db: Session = Depends(get_db),
               keys: AIKeys | None = Depends(ai_keys)):
    """Which embedding model the caller's key indexes with, and how many documents need re-indexing for it."""
    current = keys_mod.embedding_id_for(keys)
    stale = db.scalar(select(func.count()).select_from(Document).where(
        Document.owner_id == user.id, Document.purpose == "library", Document.status == "ready",
        (Document.embedding_model.is_(None)) | (Document.embedding_model != current)))
    return {"embedding_model": current, "reindex_needed": stale or 0}
