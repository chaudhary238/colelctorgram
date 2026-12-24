"""One privacy setting for the whole collection (design v9, founder 2026-12-22)

The per-view public/private switches (privacy_prefs.collection_views) are gone. Anyone
who had made any view private gets a private collection, so nothing they hid shows up.
The old keys stay in privacy_prefs (unused).

Revision ID: b4d8f2a6c9e3
Revises: a7c3e9d1f4b2
"""
from alembic import op

revision = "b4d8f2a6c9e3"
down_revision = "a7c3e9d1f4b2"
branch_labels = None
depends_on = None

UPGRADE_SQL = """
UPDATE users SET privacy_portfolio = 'private'
WHERE jsonb_typeof(privacy_prefs->'collection_views') = 'object'
  AND EXISTS (
    SELECT 1 FROM jsonb_each_text(
      CASE WHEN jsonb_typeof(privacy_prefs->'collection_views') = 'object'
           THEN privacy_prefs->'collection_views' ELSE '{}'::jsonb END
    ) AS v(view, visibility)
    WHERE v.visibility = 'private'
  )
"""


def upgrade() -> None:
    op.execute(UPGRADE_SQL)


def downgrade() -> None:
    pass  # the per-view switches were never removed from privacy_prefs
