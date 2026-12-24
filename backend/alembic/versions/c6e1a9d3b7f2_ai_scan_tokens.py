"""AI scan + scan tokens: token_accounts, token_events, scans, token_orders

Revision ID: c6e1a9d3b7f2
Revises: b4d8f2a6c9e3
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "c6e1a9d3b7f2"
down_revision = "b4d8f2a6c9e3"
branch_labels = None
depends_on = None

UID = postgresql.UUID(as_uuid=True)
TS = sa.DateTime(timezone=True)


def upgrade() -> None:
    op.create_table(
        "token_accounts",
        sa.Column("user_id", UID, sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("balance", sa.Integer(), nullable=False),
        sa.Column("free_total", sa.Integer(), nullable=False),
        sa.Column("purchased_total", sa.Integer(), nullable=False),
        sa.Column("created_at", TS, nullable=False),
    )
    op.create_table(
        "token_events",
        sa.Column("id", UID, primary_key=True),
        sa.Column("user_id", UID, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("delta", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("ref_id", sa.String(64), nullable=False),
        sa.Column("created_at", TS, nullable=False),
        sa.UniqueConstraint("kind", "ref_id", name="uq_token_events_kind_ref"),
    )
    op.create_index("idx_token_events_user_created", "token_events", ["user_id", "created_at"])
    op.create_table(
        "scans",
        sa.Column("id", UID, primary_key=True),
        sa.Column("user_id", UID, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("client_id", sa.String(64), nullable=False),
        sa.Column("photo_url", sa.Text(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("charged", sa.Boolean(), nullable=False),
        sa.Column("result", postgresql.JSONB(), nullable=True),
        sa.Column("matched_sku", sa.String(64), nullable=True),
        sa.Column("error", sa.Text(), nullable=True),
        sa.Column("model", sa.String(64), nullable=True),
        sa.Column("input_tokens", sa.Integer(), nullable=True),
        sa.Column("output_tokens", sa.Integer(), nullable=True),
        sa.Column("created_at", TS, nullable=False),
        sa.Column("finished_at", TS, nullable=True),
        sa.UniqueConstraint("user_id", "client_id", name="uq_scans_user_client"),
    )
    op.create_index("idx_scans_user_created", "scans", ["user_id", "created_at"])
    op.create_index("idx_scans_created", "scans", ["created_at"])
    op.create_table(
        "token_orders",
        sa.Column("id", UID, primary_key=True),
        sa.Column("user_id", UID, sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("pack_id", sa.String(16), nullable=False),
        sa.Column("tokens", sa.Integer(), nullable=False),
        sa.Column("amount", sa.Integer(), nullable=False),
        sa.Column("currency", sa.String(3), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("gateway_order_id", sa.String(64), nullable=True, unique=True),
        sa.Column("gateway_payment_id", sa.String(64), nullable=True, unique=True),
        sa.Column("created_at", TS, nullable=False),
        sa.Column("paid_at", TS, nullable=True),
    )
    op.create_index("idx_token_orders_user_created", "token_orders", ["user_id", "created_at"])


def downgrade() -> None:
    for t in ("token_orders", "scans", "token_events", "token_accounts"):
        op.drop_table(t)
