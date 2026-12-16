"""The signed-in user's usage summary."""


from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.core.security import CurrentUser, get_current_user
from app.db.session import get_db
from app.services import usage

router = APIRouter()


@router.get("/usage", tags=["usage"])
def get_usage(days: int = Query(30, ge=7, le=90), user: CurrentUser = Depends(get_current_user),
              db: Session = Depends(get_db)):
    """The signed-in user's usage: documents, questions, analyses, daily activity and recent events."""
    return usage.summary(db, user.id, days)
