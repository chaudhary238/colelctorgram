"""items.pinned_rank — v9 My Space pins (up to 4, public; they fill the Shelf).

Revision ID: c5f2a8d1e9b7
Revises: b3e8f1a6c2d4
Create Date: 2026-12-17
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "c5f2a8d1e9b7"
down_revision: Union[str, None] = "b3e8f1a6c2d4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("items", sa.Column("pinned_rank", sa.Integer(), nullable=True))
    op.create_index("ix_items_user_pinned", "items", ["user_id", "pinned_rank"],
                    postgresql_where=sa.text("pinned_rank IS NOT NULL"))


def downgrade() -> None:
    op.drop_index("ix_items_user_pinned", table_name="items")
    op.drop_column("items", "pinned_rank")
