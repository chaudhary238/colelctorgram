import uuid
from datetime import datetime, date, timezone

from sqlalchemy import (
    UUID, Boolean, Date, DateTime, Integer, String, Text,
    ForeignKey, CheckConstraint, Index,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


def _now():
    return datetime.now(timezone.utc)


class Item(Base):
    __tablename__ = "items"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    sku: Mapped[str | None] = mapped_column(String(64), ForeignKey("catalogue.sku"), nullable=True)
    custom_title: Mapped[str | None] = mapped_column(Text, nullable=True)

    # DF-17: free-form item details captured by the AddListing form (no catalogue match).
    brand: Mapped[str | None] = mapped_column(Text, nullable=True)
    scale: Mapped[str | None] = mapped_column(Text, nullable=True)        # scale (figures/diecast/kits) or size text (designer)
    release_year: Mapped[int | None] = mapped_column(Integer, nullable=True)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    category: Mapped[str | None] = mapped_column(Text, nullable=True)     # figures | diecast | kits | designer (custom items)

    status: Mapped[str] = mapped_column(String(16), default="owned", nullable=False)  # owned | wishlist | preorder | intel (v6 DB Contribution — unowned catalogue seed)
    # (ownership verification removed 2026-07-18 — no verify_tier; anyone can list, plain uploads)
    # DV8 — condition of YOUR copy (category-specific vocabulary; the listing keeps its own
    # condition for sale terms). Completeness = condition + value (preorder: eta + total).
    condition: Mapped[str | None] = mapped_column(String(24), nullable=True)
    value: Mapped[int] = mapped_column(Integer, default=0)  # estimated value, in minor units of value_currency
    value_currency: Mapped[str] = mapped_column(String(3), default="INR", nullable=False)  # DV4-05
    is_listed: Mapped[bool] = mapped_column(Boolean, default=False)
    # v9 pins (founder 2026-12-17: public): up to 4 owned items, 1..4 in pin order. They
    # lead the collection grid and fill the Shelf. NULL = not pinned.
    pinned_rank: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # DV8 "NEW DB" tile chip — True when this add CREATED its catalogue entry
    # (first contributor); set once at creation, never recomputed.
    is_new_to_db: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    photo_count: Mapped[int] = mapped_column(Integer, default=0)

    # DV4-01: TCG-specific spec (Trading Cards promoted to Phase-1 in BRD v1.4).
    tcg_language: Mapped[str | None] = mapped_column(String(8), nullable=True)        # EN | JP | KR | TW | Other
    tcg_product_type: Mapped[str | None] = mapped_column(Text, nullable=True)         # Single Card | Booster Box | …
    tcg_graded: Mapped[bool] = mapped_column(Boolean, default=False)
    tcg_grader: Mapped[str | None] = mapped_column(String(24), nullable=True)         # PSA | BGS | CGC | free-text "Other" company (DV8)
    tcg_cert_no: Mapped[str | None] = mapped_column(String(32), nullable=True)        # DV8 grading card — slab cert number
    tcg_grade: Mapped[str | None] = mapped_column(String(8), nullable=True)           # e.g. "9", "10", "9.5"

    preorder_ordered_at: Mapped[date | None] = mapped_column(Date, nullable=True)
    preorder_eta: Mapped[str | None] = mapped_column(Text, nullable=True)             # human window e.g. "Mar 2026", "Q2 2026", "Date to be announced"
    # DV4-03: pre-order financial + calendar layer.
    preorder_window_precision: Mapped[str | None] = mapped_column(String(8), nullable=True)  # date | month | quarter | year | tbd
    preorder_seller: Mapped[str | None] = mapped_column(Text, nullable=True)          # ordered-from store / seller
    preorder_total: Mapped[int | None] = mapped_column(Integer, nullable=True)        # paise
    preorder_deposit: Mapped[int | None] = mapped_column(Integer, nullable=True)      # paise (balance = total - deposit)
    wishlist_alert_enabled: Mapped[bool] = mapped_column(Boolean, default=False)

    # DV8 sold state — a sale keeps the copy as history (v8 item-page sold
    # treatment + undo-sold). status stays "owned"; sold = sold_at IS NOT NULL.
    sold_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    sold_price: Mapped[int | None] = mapped_column(Integer, nullable=True)  # minor units, optional

    privacy: Mapped[str] = mapped_column(String(16), default="public")

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now)

    photos: Mapped[list["ItemPhoto"]] = relationship("ItemPhoto", back_populates="item", lazy="select")

    __table_args__ = (
        CheckConstraint("sku IS NOT NULL OR custom_title IS NOT NULL", name="items_has_identity"),
        Index("idx_items_user", "user_id"),
        Index("idx_items_sku", "sku"),
        Index("idx_items_status", "status"),
        # viewer_item / quick-add-guard point read (migration a1b4d7e9c2f5) —
        # (user_id, sku) is hit on every catalogue-entry view.
        Index("idx_items_user_sku", "user_id", "sku"),
    )


class ItemPhoto(Base):
    __tablename__ = "item_photos"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    item_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("items.id", ondelete="CASCADE"), nullable=False)
    url: Mapped[str] = mapped_column(Text, nullable=False)
    # DV6-13 — personal photos are PRIVATE by default; opting in ("share to catalogue")
    # flips this true so the photo can back the item's shared reference image.
    is_public: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    uploaded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)

    item: Mapped["Item"] = relationship("Item", back_populates="photos")

    __table_args__ = (
        Index("idx_photos_item", "item_id"),
    )


def item_is_complete(item) -> bool:
    """DV8 completeness — deliberately tiny: condition + price paid (pre-order:
    ETA + total). An explicit "not announced" window counts as an answer, not a
    gap (v8 bug list). Wishlist/intel rows are never 'incomplete'. Duck-typed so
    both full Item entities and column-row results work."""
    # A sold copy is history — it is never "incomplete" and never nags.
    if getattr(item, "sold_at", None):
        return True
    if item.status == "preorder":
        has_eta = bool(item.preorder_eta) or item.preorder_window_precision == "tbd"
        return has_eta and bool(item.preorder_total)
    if item.status == "owned":
        return bool(item.condition) and (item.value or 0) > 0
    return True
