"""catalogue_contributions — v9 "Contribute to this" (reviewed; XP on acceptance).

Revision ID: b3e8f1a6c2d4
Revises: a9d4c2e7f1b3
Create Date: 2026-12-17
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "b3e8f1a6c2d4"
down_revision: Union[str, None] = "a9d4c2e7f1b3"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "catalogue_contributions",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("sku", sa.String(64), sa.ForeignKey("catalogue.sku", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("field", sa.String(32), nullable=True),
        sa.Column("value", sa.Text(), nullable=True),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("photos", postgresql.JSONB(), nullable=True),
        sa.Column("status", sa.String(16), nullable=False, server_default="pending"),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("xp_awarded", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("decided_by", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
    )
    op.create_index("ix_catcontrib_status", "catalogue_contributions", ["status", "created_at"])
    op.create_index("ix_catcontrib_sku", "catalogue_contributions", ["sku", "status"])


def downgrade() -> None:
    op.drop_index("ix_catcontrib_sku", table_name="catalogue_contributions")
    op.drop_index("ix_catcontrib_status", table_name="catalogue_contributions")
    op.drop_table("catalogue_contributions")
