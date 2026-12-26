"""AI scan + scan tokens (founder design 2026-12-24).

The balance lives in its own table, not on `users`: only these screens need it, and every
change is one row in the append-only `token_events` ledger (balance = SUM(delta)).
"""
import uuid
from datetime import datetime, timezone

from sqlalchemy import UUID, Boolean, DateTime, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


def _now():
    return datetime.now(timezone.utc)


class TokenAccount(Base):
    __tablename__ = "token_accounts"

    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    balance: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Free tokens granted: the "/10" in "9/10 left" until the first purchase.
    free_total: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    purchased_total: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_now)


class TokenEvent(Base):
    __tablename__ = "token_events"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    delta: Mapped[int] = mapped_column(Integer, nullable=False)
    kind: Mapped[str] = mapped_column(String(16), nullable=False)  # free | scan | refund | purchase | admin
    ref_id: Mapped[str] = mapped_column(String(64), nullable=False)  # user id | scan id | order id | random (admin)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_now)

    __table_args__ = (
        UniqueConstraint("kind", "ref_id", name="uq_token_events_kind_ref"),  # each event counts once
        Index("idx_token_events_user_created", "user_id", "created_at"),
    )


class Scan(Base):
    __tablename__ = "scans"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    # Made by the browser per photo, so a double tap or a retry can't charge twice.
    client_id: Mapped[str] = mapped_column(String(64), nullable=False)
    photo_url: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="processing")  # processing | new | match | unidentified | failed
    charged: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    result: Mapped[dict | None] = mapped_column(JSONB, nullable=True)  # {title, category, attrs}
    matched_sku: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # Set when the user adds the entry: its sku, and {"changed": [...], "filled": [...]} field
    # ids, i.e. what the AI got wrong and what it left empty. Measures accuracy in real use.
    added_sku: Mapped[str | None] = mapped_column(String(64), nullable=True)
    corrections: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    model: Mapped[str | None] = mapped_column(String(64), nullable=True)
    input_tokens: Mapped[int | None] = mapped_column(Integer, nullable=True)
    output_tokens: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_now)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    __table_args__ = (
        UniqueConstraint("user_id", "client_id", name="uq_scans_user_client"),
        Index("idx_scans_user_created", "user_id", "created_at"),
        Index("idx_scans_created", "created_at"),
    )


class TokenOrder(Base):
    __tablename__ = "token_orders"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    # Kept (without the user) when an account is deleted: it's a payment record.
    user_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    pack_id: Mapped[str] = mapped_column(String(16), nullable=False)
    tokens: Mapped[int] = mapped_column(Integer, nullable=False)
    amount: Mapped[int] = mapped_column(Integer, nullable=False)  # paise
    currency: Mapped[str] = mapped_column(String(3), nullable=False, default="INR")
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="created")  # created | paid
    gateway_order_id: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)
    gateway_payment_id: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_now)
    paid_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    __table_args__ = (Index("idx_token_orders_user_created", "user_id", "created_at"),)
