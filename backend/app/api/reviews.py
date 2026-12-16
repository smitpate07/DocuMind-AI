"""Human review of analyses/comparisons, and reports (approved reviews) as PDF/Word."""

import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import owned_or_404
from app.core.security import CurrentUser, get_current_user
from app.db.models import Review
from app.db.session import get_db
from app.schemas import (
    ReviewOut,
    ReviewStatus,
    ReviewUpdate,
)
from app.services import reports

router = APIRouter()


@router.get("/reviews", response_model=list[ReviewOut], tags=["reviews"])
def list_reviews(status_filter: ReviewStatus | None = Query(None, alias="status"),
                 user: CurrentUser = Depends(get_current_user), db: Session = Depends(get_db)):
    stmt = select(Review).where(Review.owner_id == user.id)
    if status_filter:
        stmt = stmt.where(Review.status == status_filter)
    return db.scalars(stmt.order_by(Review.created_at.desc()).limit(100)).all()


@router.get("/reviews/{review_id}", response_model=ReviewOut, tags=["reviews"])
def get_review(review_id: uuid.UUID, user: CurrentUser = Depends(get_current_user),
               db: Session = Depends(get_db)):
    return owned_or_404(db, Review, review_id, user.id, "Review")


@router.put("/reviews/{review_id}", response_model=ReviewOut, tags=["reviews"])
def update_review(review_id: uuid.UUID, body: ReviewUpdate, user: CurrentUser = Depends(get_current_user),
                  db: Session = Depends(get_db)):
    review = owned_or_404(db, Review, review_id, user.id, "Review")
    if body.content is not None:
        if review.status == "approved":
            raise HTTPException(status.HTTP_409_CONFLICT, "Approved reports can't be edited")
        review.content = {**body.content, "source_documents": review.content.get("source_documents", [])}
        if isinstance(body.content.get("title"), str) and body.content["title"].strip():
            review.title = body.content["title"].strip()[:300]
    if body.reviewer_notes is not None:
        review.reviewer_notes = body.reviewer_notes
    if body.status is not None:
        review.status = body.status
    db.flush()
    return review


@router.delete("/reviews/{review_id}", status_code=status.HTTP_204_NO_CONTENT, tags=["reviews"])
def delete_review(review_id: uuid.UUID, user: CurrentUser = Depends(get_current_user),
                  db: Session = Depends(get_db)):
    db.delete(owned_or_404(db, Review, review_id, user.id, "Review"))
    return Response(status_code=status.HTTP_204_NO_CONTENT)

@router.get("/reports", response_model=list[ReviewOut], tags=["reports"])
def list_reports(user: CurrentUser = Depends(get_current_user), db: Session = Depends(get_db)):
    return db.scalars(select(Review).where(Review.owner_id == user.id, Review.status == "approved")
                      .order_by(Review.updated_at.desc()).limit(100)).all()


@router.get("/reports/{review_id}/download", tags=["reports"])
def download_report(review_id: uuid.UUID, format: Literal["pdf", "docx"] = "pdf",
                    user: CurrentUser = Depends(get_current_user), db: Session = Depends(get_db)):
    review = owned_or_404(db, Review, review_id, user.id, "Report")
    if review.status != "approved":
        raise HTTPException(status.HTTP_409_CONFLICT, "Only approved reviews can be exported as reports")
    if format == "pdf":
        data, media = reports.to_pdf(review), "application/pdf"
    else:
        data = reports.to_docx(review)
        media = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    name = f"documind-report-{review.id.hex[:8]}.{format}"
    return Response(data, media_type=media, headers={"Content-Disposition": f'attachment; filename="{name}"'})
