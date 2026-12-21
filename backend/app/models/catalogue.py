import uuid
from datetime import datetime, timezone

from sqlalchemy import UUID, Boolean, Computed, DateTime, ForeignKey, Integer, String, Text, Index
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


def _now():
    return datetime.now(timezone.utc)


# Word search (founder QA 2026-12-21): one stored, lowercase, accent-free text per entry
# with every space and punctuation mark removed — title, brand, sku and the main field
# values. Postgres keeps it current on every insert/update (generated column), and a
# trigram index makes the per-word LIKE fast. scorred_unaccent is an IMMUTABLE wrapper
# around unaccent (migration a7c3e9d1f4b2), which generated columns require.
UNACCENT_FN = (
    "CREATE OR REPLACE FUNCTION scorred_unaccent(text) RETURNS text "
    "LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT "
    "AS $$ SELECT public.unaccent('public.unaccent'::regdictionary, $1) $$"
)
SEARCH_FIELDS = ("brand", "franchise", "series", "game", "set", "make", "theme")
SEARCH_TEXT_SQL = (
    "regexp_replace(scorred_unaccent(lower(coalesce(norm_title, '') || ' ' || brand || ' ' || sku"
    + "".join(f" || ' ' || coalesce(fields ->> '{k}', '')" for k in SEARCH_FIELDS)
    + ")), '[^a-z0-9]', '', 'g')"
)


class Catalogue(Base):
    __tablename__ = "catalogue"

    sku: Mapped[str] = mapped_column(String(64), primary_key=True)
    title: Mapped[str] = mapped_column(Text, nullable=False)
    # DV6-12 — normalized title (lower/accent-folded/punctuation-stripped) for fuzzy
    # de-dup search + the resolve-or-create write guard. Keep in sync with title via
    # app.services.catalogue.norm_title on every insert/update.
    norm_title: Mapped[str | None] = mapped_column(Text, nullable=True)
    brand: Mapped[str] = mapped_column(Text, nullable=False)
    category: Mapped[str] = mapped_column(String(32), nullable=False)  # figures | designer | kits | diecast | tcg
    scale: Mapped[str | None] = mapped_column(String(16), nullable=True)
    year: Mapped[str | None] = mapped_column(String(8), nullable=True)
    # DV6-13 — shared blurb about the item (seeds the add form's description on pick).
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    tone: Mapped[str] = mapped_column(String(16), default="ink")
    est_retail_price: Mapped[int] = mapped_column(Integer, default=0)  # paise
    thumbnail_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Ingest-only metadata from ingestion/catalogue/ (barcode, release date, grade,
    # TCG language/set, manufacturer, source link + price, extra photo URLs).
    # Founder 2026-09-27: stored, NEVER shown — keep it out of every API serializer.
    attributes: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    # v9 public database fields — canonical values from app/data/catalogue_fields.json
    # (founder 2026-12-17). Shown on the item page and filterable; `attributes` stays hidden.
    fields: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict, server_default="{}")
    search_text: Mapped[str | None] = mapped_column(Text, Computed(SEARCH_TEXT_SQL, persisted=True))

    submitted_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    # DV6-13 — trust-by-default moderation: community entries are live immediately and
    # `status` supports reactive takedown ('live' | 'removed'). Visibility = status !=
    # 'removed'. Verification is a SEPARATE, purely informational axis:
    #   is_verified TRUE  -> "Scorred Verified" (an admin checked this record)
    #   is_verified FALSE -> "Pending verification"
    # Defaults FALSE and is only ever set by an admin action — creating an entry, even
    # as an admin, must never self-verify it (migration d4f2a7c9e610).
    is_verified: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="live", nullable=False)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now)

    __table_args__ = (
        Index("idx_catalogue_category", "category"),
        Index("idx_catalogue_brand", "brand"),
        Index("idx_catalogue_search_trgm", "search_text", postgresql_using="gin",
              postgresql_ops={"search_text": "gin_trgm_ops"}),
    )


class CatalogueRating(Base):
    """DV8 — v8 reintroduces ratings on CATALOGUE ENTRIES only (the 2026-07-18
    app-wide star removal stands for user/seller ratings). One 1-5 rating per
    user per sku, changeable in place; the item page shows the aggregate as a
    score block plus the viewer's own stars."""
    __tablename__ = "catalogue_ratings"

    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    sku: Mapped[str] = mapped_column(String(64), ForeignKey("catalogue.sku", ondelete="CASCADE"), primary_key=True)
    rating: Mapped[int] = mapped_column(Integer, nullable=False)  # 1-5, CHECK-constrained in the migration
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now)

    __table_args__ = (
        Index("idx_catalogue_ratings_sku", "sku"),
    )


class CatalogueComment(Base):
    """DV8-18 — comments on a catalogue entry (the unified item page's thread,
    'same pattern as a post'). Post comments are post_id-NOT-NULL, so entries
    carry their own table; parent_id gives one level of threading like posts."""
    __tablename__ = "catalogue_comments"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    sku: Mapped[str] = mapped_column(String(64), ForeignKey("catalogue.sku", ondelete="CASCADE"), nullable=False)
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    parent_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("catalogue_comments.id", ondelete="CASCADE"), nullable=True)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)

    __table_args__ = (
        Index("idx_catalogue_comments_sku", "sku", "created_at"),
    )


class CatalogueCommentLike(Base):
    """v8 Cards.jsx :356-359 — per-comment hearts on the catalogue thread (post
    comments have CommentLike; the entry thread had none). One like per user."""
    __tablename__ = "catalogue_comment_likes"

    comment_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("catalogue_comments.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


class CatalogueContribution(Base):
    """v9 "Contribute to this" — a collector's proposed improvement to a database entry.

    Every contribution is reviewed by Scorred; XP and credit land only on acceptance
    (+10, +15 on an already-reviewed entry, +5 for a confirmed duplicate/problem report).
    kind: field (one Details value) | fix | photos | info | duplicate | problem | removal.
    An accepted `field` contribution writes `value` into catalogue.fields[field].
    """
    __tablename__ = "catalogue_contributions"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    sku: Mapped[str] = mapped_column(String(64), ForeignKey("catalogue.sku", ondelete="CASCADE"), nullable=False)
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    field: Mapped[str | None] = mapped_column(String(32), nullable=True)
    value: Mapped[str | None] = mapped_column(Text, nullable=True)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    photos: Mapped[list | None] = mapped_column(JSONB, nullable=True)
    status: Mapped[str] = mapped_column(String(16), default="pending", nullable=False)  # pending | accepted | rejected
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)  # rejection reason shown to the contributor
    xp_awarded: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    decided_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=True)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)

    __table_args__ = (
        Index("ix_catcontrib_status", "status", "created_at"),
        Index("ix_catcontrib_sku", "sku", "status"),
    )
