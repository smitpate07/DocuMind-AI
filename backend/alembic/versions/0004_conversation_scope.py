"""conversation scope: which collection a chat searched (kept when the chat is reopened)

Revision ID: 0004
Revises: 0003
Create Date: 2026-12-10
"""
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql as pg

from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # collection_id: NULL = all documents, or the collection was deleted (then collection_name is still set,
    # so the chat can say which collection it used to search).
    op.add_column("conversations", sa.Column("collection_id", pg.UUID(as_uuid=True),
                                             sa.ForeignKey("collections.id", ondelete="SET NULL")))
    op.add_column("conversations", sa.Column("collection_name", sa.String(200)))


def downgrade() -> None:
    op.drop_column("conversations", "collection_name")
    op.drop_column("conversations", "collection_id")
