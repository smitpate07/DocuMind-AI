"""documents.embedding_model: which embedding model indexed each document

With bring-your-own keys, users can index with Gemini, OpenAI or Hugging Face embeddings. Vectors from different
models can't be compared, so search only uses documents indexed with the user's current model, and the workspace
offers to re-index the rest after a provider switch.

Revision ID: 0005
Revises: 0004
Create Date: 2026-12-13
"""
import sqlalchemy as sa

from alembic import op
from app.core.config import get_settings

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("documents", sa.Column("embedding_model", sa.String(200)))
    # Documents indexed so far used the server's own embedding settings.
    s = get_settings()
    current = f"{s.embedding_provider}:{s.embedding_model}:{s.embedding_dimensions}"
    op.execute(sa.text("UPDATE documents SET embedding_model = :m WHERE chunk_count > 0").bindparams(m=current))


def downgrade() -> None:
    op.drop_column("documents", "embedding_model")
