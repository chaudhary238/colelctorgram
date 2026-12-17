"""posts.share_card — v9 share-card posts (snapshot JSON; no XP).

Revision ID: e2b6c8f4a9d1
Revises: d7a3e9c4b1f6
Create Date: 2026-12-17
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "e2b6c8f4a9d1"
down_revision: Union[str, None] = "d7a3e9c4b1f6"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("posts", sa.Column("share_card", postgresql.JSONB(), nullable=True))
    op.add_column("users", sa.Column("badges_seen_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column("users", "badges_seen_at")
    op.drop_column("posts", "share_card")
