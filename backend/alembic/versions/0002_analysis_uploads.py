"""analysis-only uploads: document purpose + expiry

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-10
"""
import sqlalchemy as sa

from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # 'library' = normal workspace document (indexed for Ask AI); 'analysis' = uploaded only for
    # Analyze/Compare: parsed but not indexed, hidden from the document list, deleted after expires_at.
    op.add_column("documents", sa.Column("purpose", sa.String(16), nullable=False, server_default="library"))
    op.add_column("documents", sa.Column("expires_at", sa.DateTime(timezone=True)))
    op.create_index("ix_documents_owner_purpose", "documents", ["owner_id", "purpose", "created_at"])


def downgrade() -> None:
    op.drop_index("ix_documents_owner_purpose", table_name="documents")
    op.drop_column("documents", "expires_at")
    op.drop_column("documents", "purpose")
