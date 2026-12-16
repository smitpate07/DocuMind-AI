"""Usage summary for one user, computed from the backend database (nothing kept in the browser)."""

from datetime import UTC, date, datetime, timedelta

from sqlalchemy import Date, cast, func, literal_column, select
from sqlalchemy.orm import Session

from app.db.models import Conversation, Document, Job, Message, Review

RECENT_LIMIT = 15


def _day(col):
    # A literal (not a bind parameter), so SELECT and GROUP BY are the identical expression to Postgres.
    return cast(func.timezone(literal_column("'UTC'"), col), Date)


def _daily(db: Session, stmt, col, since: datetime) -> dict[date, int]:
    rows = db.execute(stmt.where(col >= since).group_by(_day(col))).all()
    return {d: int(n) for d, n in rows}


def summary(db: Session, owner_id: str, days: int = 30) -> dict:
    now = datetime.now(UTC)
    since = datetime.combine((now - timedelta(days=days - 1)).date(), datetime.min.time(), tzinfo=UTC)

    # ------------------------------------------------------------------ documents (workspace + analysis-only)
    d = db.execute(
        select(
            func.count().filter(Document.purpose == "library"),
            func.count().filter(Document.purpose == "library", Document.status == "ready"),
            func.count().filter(Document.purpose == "library", Document.status.in_(("queued", "processing"))),
            func.count().filter(Document.purpose == "library", Document.status == "failed"),
            func.coalesce(func.sum(Document.page_count).filter(Document.purpose == "library"), 0),
            func.coalesce(func.sum(Document.size_bytes), 0),
            func.count().filter(Document.purpose == "analysis"),
        ).where(Document.owner_id == owner_id)
    ).one()

    # ---------------------------------------------------------------------------------- questions & chats
    msg = (select(func.count().filter(Message.role == "user"),
                  func.count().filter(Message.role == "assistant"),
                  func.count().filter(Message.role == "assistant", func.jsonb_array_length(Message.citations) > 0))
           .join(Conversation, Conversation.id == Message.conversation_id)
           .where(Conversation.owner_id == owner_id))
    questions, answers, cited = db.execute(msg).one()
    conversations = db.scalar(select(func.count()).select_from(Conversation).where(Conversation.owner_id == owner_id))

    # ------------------------------------------------------------------------------- analyses & reports
    r = db.execute(
        select(
            func.count().filter(Review.kind == "analysis"),
            func.count().filter(Review.kind == "compare"),
            *(func.count().filter(Review.status == status)
              for status in ("pending", "approved", "rejected", "changes_requested")),
        ).where(Review.owner_id == owner_id)
    ).one()

    # ------------------------------------------------------------------------------------ daily activity
    uploads = _daily(db, select(_day(Document.created_at), func.count())
                     .where(Document.owner_id == owner_id), Document.created_at, since)
    asked = _daily(db, select(_day(Message.created_at), func.count())
                   .join(Conversation, Conversation.id == Message.conversation_id)
                   .where(Conversation.owner_id == owner_id, Message.role == "user"), Message.created_at, since)
    analysed = _daily(db, select(_day(Review.created_at), func.count())
                      .where(Review.owner_id == owner_id), Review.created_at, since)
    daily = []
    for i in range(days):
        day = (since + timedelta(days=i)).date()
        daily.append({"date": day.isoformat(), "uploads": uploads.get(day, 0), "questions": asked.get(day, 0),
                      "analyses": analysed.get(day, 0)})

    return {
        "documents": {"total": d[0], "ready": d[1], "processing": d[2], "failed": d[3], "pages": int(d[4]),
                      "storage_bytes": int(d[5]), "analysis_uploads": d[6]},
        "chat": {"questions": questions, "answers": answers, "cited_answers": cited, "conversations": conversations},
        "analyses": {"analyses": r[0], "comparisons": r[1],
                     "reviews": {"pending": r[2], "approved": r[3], "rejected": r[4], "changes_requested": r[5]},
                     "reports": r[3]},
        "daily": daily,
        "days": days,
        "recent": recent_activity(db, owner_id),
    }


def recent_activity(db: Session, owner_id: str, limit: int = RECENT_LIMIT) -> list[dict]:
    """Latest events across uploads, questions, analyses and failed jobs, newest first."""
    events: list[dict] = []
    for doc in db.scalars(select(Document).where(Document.owner_id == owner_id)
                          .order_by(Document.created_at.desc()).limit(limit)):
        what = "Uploaded for analysis" if doc.purpose == "analysis" else "Uploaded"
        events.append({"kind": "upload", "text": f"{what} {doc.filename}", "at": doc.created_at})
    for text, at in db.execute(select(Message.content, Message.created_at)
                               .join(Conversation, Conversation.id == Message.conversation_id)
                               .where(Conversation.owner_id == owner_id, Message.role == "user")
                               .order_by(Message.created_at.desc()).limit(limit)):
        events.append({"kind": "question", "text": f"Asked: {text[:90]}", "at": at})
    for rev in db.scalars(select(Review).where(Review.owner_id == owner_id)
                          .order_by(Review.updated_at.desc()).limit(limit)):
        label = "Analysis" if rev.kind == "analysis" else "Comparison"
        state = {"pending": "ready for review", "approved": "approved", "rejected": "rejected",
                 "changes_requested": "changes requested"}[rev.status]
        events.append({"kind": "review", "text": f"{label} {state}: {rev.title[:80]}", "at": rev.updated_at})
    failed = (select(Job.kind, Job.error, Job.updated_at).where(Job.owner_id == owner_id, Job.status == "failed")
              .order_by(Job.updated_at.desc()).limit(limit))
    for kind, error, at in db.execute(failed):
        events.append({"kind": "failure", "text": f"{kind.capitalize()} failed: {(error or '')[:80]}", "at": at})
    events.sort(key=lambda e: e["at"], reverse=True)
    return [{**e, "at": e["at"].isoformat()} for e in events[:limit]]

