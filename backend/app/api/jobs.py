"""Background job status (ingest, analysis, compare)."""

import uuid

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import owned_or_404
from app.core.security import CurrentUser, get_current_user
from app.db.models import Job
from app.db.session import get_db
from app.schemas import (
    JobOut,
)

router = APIRouter()


@router.get("/jobs", response_model=list[JobOut], tags=["jobs"])
def list_jobs(limit: int = Query(20, ge=1, le=100), user: CurrentUser = Depends(get_current_user),
              db: Session = Depends(get_db)):
    return db.scalars(select(Job).where(Job.owner_id == user.id).order_by(Job.created_at.desc())
                      .limit(limit)).all()


@router.get("/jobs/{job_id}", response_model=JobOut, tags=["jobs"])
def get_job(job_id: uuid.UUID, user: CurrentUser = Depends(get_current_user), db: Session = Depends(get_db)):
    return owned_or_404(db, Job, job_id, user.id, "Job")
