"""catalogue.search_text — stored word-search text + trigram index (founder QA 2026-12-21)

Revision ID: a7c3e9d1f4b2
Revises: f3a8d1c6b2e7
"""
from alembic import op

from app.models.catalogue import SEARCH_TEXT_SQL, UNACCENT_FN

revision = "a7c3e9d1f4b2"
down_revision = "f3a8d1c6b2e7"
branch_labels = None
depends_on = None

def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS unaccent")
    op.execute("CREATE EXTENSION IF NOT EXISTS pg_trgm")
    op.execute(UNACCENT_FN)
    op.execute(f"ALTER TABLE catalogue ADD COLUMN search_text text GENERATED ALWAYS AS ({SEARCH_TEXT_SQL}) STORED")
    op.execute("CREATE INDEX idx_catalogue_search_trgm ON catalogue USING gin (search_text gin_trgm_ops)")


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS idx_catalogue_search_trgm")
    op.execute("ALTER TABLE catalogue DROP COLUMN IF EXISTS search_text")
    op.execute("DROP FUNCTION IF EXISTS scorred_unaccent(text)")
