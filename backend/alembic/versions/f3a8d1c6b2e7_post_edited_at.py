"""posts.edited_at — "Edited" label for owner edits (founder QA 2026-12-21)

Revision ID: f3a8d1c6b2e7
Revises: e2b6c8f4a9d1
"""
from alembic import op
import sqlalchemy as sa

revision = "f3a8d1c6b2e7"
down_revision = "e2b6c8f4a9d1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("posts", sa.Column("edited_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column("posts", "edited_at")
