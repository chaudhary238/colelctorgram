"""catalogue.fields — public, canonical database fields (design_v9 DbSchema).

Revision ID: a9d4c2e7f1b3
Revises: e8c3a5d1f7b2
Create Date: 2026-12-17

Founder 2026-12-17: per-category fields are shown and filterable, using v9's curated
lists. `attributes` stays ingest-only (stored, never shown); `fields` holds the clean,
public values ({"line": "S.H.Figuarts", "franchise": "Marvel", ...}). Backfilled by
scripts/map_catalogue_fields.py (dry-run by default).
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "a9d4c2e7f1b3"
down_revision: Union[str, None] = "e8c3a5d1f7b2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("catalogue", sa.Column("fields", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")))
    # Filters are JSONB containment queries (fields @> '{"line": "Mafex"}').
    op.create_index("ix_catalogue_fields_gin", "catalogue", ["fields"], postgresql_using="gin")


def downgrade() -> None:
    op.drop_index("ix_catalogue_fields_gin", table_name="catalogue")
    op.drop_column("catalogue", "fields")
