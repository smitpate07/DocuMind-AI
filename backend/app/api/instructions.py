"""Per-user extra guidance for each workflow (added to the built-in rules)."""


from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.security import CurrentUser, get_current_user
from app.db.models import Instruction
from app.db.session import get_db
from app.llm.prompts import DEFAULT_INSTRUCTIONS
from app.schemas import (
    InstructionOut,
    InstructionUpdate,
    Workflow,
)

router = APIRouter()


@router.get("/instructions", response_model=list[InstructionOut], tags=["instructions"])
def list_instructions(user: CurrentUser = Depends(get_current_user), db: Session = Depends(get_db)):
    saved = {i.workflow: i.text for i in db.scalars(select(Instruction).where(Instruction.owner_id == user.id))}
    return [InstructionOut(workflow=w, text=saved.get(w, default)) for w, default in DEFAULT_INSTRUCTIONS.items()]


@router.put("/instructions/{workflow}", response_model=InstructionOut, tags=["instructions"])
def update_instruction(workflow: Workflow, body: InstructionUpdate, user: CurrentUser = Depends(get_current_user),
                       db: Session = Depends(get_db)):
    row = db.get(Instruction, {"owner_id": user.id, "workflow": workflow})
    if row is None:
        row = Instruction(owner_id=user.id, workflow=workflow, text=body.text)
        db.add(row)
    else:
        row.text = body.text
    return InstructionOut(workflow=workflow, text=body.text)
