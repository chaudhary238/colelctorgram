"""scans: what the user added after the scan, and which AI answers they changed

Revision ID: d2f7b1c4e8a5
Revises: c6e1a9d3b7f2
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "d2f7b1c4e8a5"
down_revision = "c6e1a9d3b7f2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("scans", sa.Column("added_sku", sa.String(64), nullable=True))
    op.add_column("scans", sa.Column("corrections", postgresql.JSONB(), nullable=True))


def downgrade() -> None:
    op.drop_column("scans", "corrections")
    op.drop_column("scans", "added_sku")
