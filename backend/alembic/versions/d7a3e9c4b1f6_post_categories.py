"""posts.categories — v9 multi-category posts + Other ("general").

Revision ID: d7a3e9c4b1f6
Revises: c5f2a8d1e9b7
Create Date: 2026-12-17
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "d7a3e9c4b1f6"
down_revision: Union[str, None] = "c5f2a8d1e9b7"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("posts", sa.Column("categories", postgresql.ARRAY(sa.Text()), nullable=True))
    # Backfill: existing posts keep their single category; untagged ones become Other.
    op.execute("UPDATE posts SET categories = CASE WHEN category IS NOT NULL THEN ARRAY[category] ELSE ARRAY['general'] END")
    op.create_index("ix_posts_categories_gin", "posts", ["categories"], postgresql_using="gin")


def downgrade() -> None:
    op.drop_index("ix_posts_categories_gin", table_name="posts")
    op.drop_column("posts", "categories")
