"""Central-catalogue de-dup service (DV6-12).

`norm_title` normalizes a title the same way the backfill migration does (lower,
accent-fold, non-alphanumeric runs → single space, trim) so the app and the DB
agree. `resolve_or_create` is the server-side write guard behind the
"search-first, create-only-as-fallback" add flow: it links a free-text add to a
strong existing match instead of minting a duplicate, and only creates a new
(pending) catalogue entry when nothing close exists.
"""
import re
import unicodedata
import uuid
from typing import Optional

from fastapi import HTTPException
from sqlalchemy import and_, case, func, literal, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.catalogue import Catalogue
from app.models.item import Item, ItemPhoto
from app.models.user import User
from app.services.gamification import award_xp

# Similarity bands (pg_trgm similarity, 0..1):
#   >= HIGH        → server auto-links to the existing entry (no duplicate, no XP)
#   MEDIUM..HIGH   → shown as candidates in /catalogue/search (user decides)
#   < MEDIUM       → treated as new
MATCH_HIGH = 0.7
MATCH_MEDIUM = 0.35


def norm_scale(s: Optional[str]) -> Optional[str]:
    """Canonical scale notation: a FORWARD SLASH, never a colon (Change Spec §5).

    `1:300` and `1/300` are the same scale, but they are different strings, so a
    colon-form row silently drops out of its own filter group and shows up as a second,
    near-duplicate option in the Database's scale list. Everything that writes a scale —
    the add flow, the admin console, importers, seeds — goes through here so the two forms
    can never coexist.

    Only the `1:N` shape is rewritten. Free-text scales ("Non-scale", "1/6 scale") are
    trimmed and otherwise left alone; empty and the "—" placeholder become NULL.
    """
    s = (s or "").strip()
    if not s or s == "—":
        return None
    # 1 : 300 → 1/300, with any spacing around the separator collapsed.
    m = re.fullmatch(r"(\d+)\s*[:/]\s*(\d+)", s)
    if m:
        return f"{m.group(1)}/{m.group(2)}"
    return s


def norm_title(s: Optional[str]) -> str:
    """Lowercase, strip diacritics, collapse every non-alphanumeric run to a single
    space, and trim. Mirrors the SQL backfill (lower(unaccent(...)) + regexp)."""
    if not s:
        return ""
    s = unicodedata.normalize("NFKD", s)
    s = "".join(c for c in s if not unicodedata.combining(c))
    s = re.sub(r"[^a-z0-9]+", " ", s.lower())
    return s.strip()


# ── Word search (founder QA 2026-12-21) ─────────────────────────────────────
# "spiderman" must find "Spider-Man", "spider man" must find "Spiderman", and
# "2 DLX" must still surface DLX entries. Entries are matched on catalogue.search_text
# (stored, spaces/accents/punctuation removed — see the model), word by word, and ranked
# by how much of the query they contain, weighted by word length so "dlx" outweighs
# "2". An entry needs at least half the query's weight to count as a hit.
def _compact(s: str) -> str:
    return norm_title(s).replace(" ", "")


def word_match(q: str):
    """(filter, rank) for a free-text catalogue query, or None when `q` has no
    letters or digits. `rank` = matched word weight; higher is better."""
    words = [w for w in dict.fromkeys(norm_title(q).split()) if w]
    if not words:
        return None
    col = Catalogue.search_text
    weight = lambda w: max(1, len(w))
    total = sum(weight(w) for w in words)
    rank = sum((case((col.like(f"%{w}%"), weight(w)), else_=0) for w in words), literal(0))
    whole = _compact(q)
    if len(words) > 1 and whole:
        # The whole query run together ("spider man" → "spiderman") also counts in full.
        rank = rank + case((col.like(f"%{whole}%"), total), else_=0)
    cond = rank >= total / 2
    # When short words (< 3 letters: no trigrams) can't reach the bar alone, an entry
    # must contain one of the long words — an indexable OR that skips most rows.
    long_words = [w for w in words if len(w) >= 3]
    if long_words and sum(weight(w) for w in words if len(w) < 3) < total / 2:
        cond = and_(or_(*(col.like(f"%{w}%") for w in long_words)), cond)
    return cond, rank


CATALOGUE_CATEGORIES = {"figures", "diecast", "kits", "designer", "tcg"}


async def shared_photos(
    db: AsyncSession, thumbnails: dict[str, Optional[str]], limit: int = 6
) -> dict[str, list[str]]:
    """Gallery per SKU: the reference image first, then photos collectors chose to
    share to the catalogue. `thumbnails` maps sku → thumbnail_url. Private photos
    (is_public false, the DV6-13 default) never appear here."""
    out = {sku: [thumb] if thumb else [] for sku, thumb in thumbnails.items()}
    if not out:
        return out
    rows = (await db.execute(
        select(Item.sku, ItemPhoto.url).join(Item, Item.id == ItemPhoto.item_id)
        .where(Item.sku.in_(out), ItemPhoto.is_public.is_(True))
        .order_by(ItemPhoto.uploaded_at)
    )).all()
    for sku, url in rows:
        if url not in out[sku] and len(out[sku]) < limit:
            out[sku].append(url)
    return out


async def hide_shared_photos(db: AsyncSession, entry: Catalogue, urls: list[str]) -> int:
    """Take photos off a Database entry's gallery. The collector keeps theirs, private on
    their own item. A removed cover falls back to the next shared photo, else none."""
    if not urls:
        return 0
    photos = (await db.execute(
        select(ItemPhoto).join(Item, Item.id == ItemPhoto.item_id)
        .where(Item.sku == entry.sku, ItemPhoto.url.in_(urls), ItemPhoto.is_public.is_(True))
    )).scalars().all()
    for p in photos:
        p.is_public = False
    await db.flush()
    removed = {p.url for p in photos}
    if entry.thumbnail_url in urls:
        removed.add(entry.thumbnail_url)
        entry.thumbnail_url = next(iter((await shared_photos(db, {entry.sku: None}, limit=1))[entry.sku]), None)
    return len(removed)


async def best_match(
    db: AsyncSession, category: str, q_norm: str, min_score: float = MATCH_MEDIUM
) -> Optional[tuple[Catalogue, float]]:
    """Highest-similarity catalogue entry in `category` whose norm_title scores
    >= min_score against `q_norm`. Includes pending (unapproved) entries so a second
    contributor de-dups onto the first's pending entry."""
    if len(q_norm) < 3:
        return None
    score = func.similarity(Catalogue.norm_title, q_norm)
    stmt = (
        select(Catalogue, score.label("score"))
        .where(Catalogue.category == category, Catalogue.status != "removed", score >= min_score)
        .order_by(score.desc())
        .limit(1)
    )
    row = (await db.execute(stmt)).first()
    if not row:
        return None
    return row[0], float(row[1])


async def near_matches(db: AsyncSession, category: str, q_norm: str, limit: int = 12) -> list[Catalogue]:
    """Entries whose title resembles this one, best first. Also counts a title that sits inside a longer
    one ("spider man advanced suit" in "s h figuarts spider man advanced suit …")."""
    if len(q_norm) < 3:
        return []
    score = func.greatest(func.similarity(Catalogue.norm_title, q_norm), func.word_similarity(q_norm, Catalogue.norm_title) * 0.9)
    return list((await db.execute(
        select(Catalogue).where(Catalogue.category == category, Catalogue.status != "removed", score >= MATCH_MEDIUM)
        .order_by(score.desc(), Catalogue.sku).limit(limit))).scalars().all())


async def resolve_or_create(
    db: AsyncSession,
    user: User,
    *,
    title: str,
    brand: Optional[str],
    category: Optional[str],
    scale: Optional[str],
    release_year: Optional[int],
    value: int,
    cover_url: Optional[str] = None,
    description: Optional[str] = None,
    fields: Optional[dict] = None,
    confirmed_new: bool = False,
) -> tuple[str, int, bool]:
    """Resolve a free-text add to a catalogue SKU.

    Returns (sku, xp_awarded, matched_existing):
      • strong match (>= MATCH_HIGH) → link to it, 0 XP, matched=True
      • `confirmed_new` (the user saw the close matches and said "not mine") → never link;
        the reviewer still gets the possible-duplicate check
      • else                        → create a NEW live entry, +50 XP (deduped), matched=False

    Creating a new entry REQUIRES `cover_url` — the mandatory shared reference image
    (DV6-13). Community entries go live immediately (trust-by-default); admin-added ones
    are flagged Official.
    """
    cat = category or "figures"
    q_norm = norm_title(title)

    match = None if confirmed_new else await best_match(db, cat, q_norm, min_score=MATCH_HIGH)
    if match:
        entry, _score = match
        return entry.sku, 0, True

    if not (cover_url or "").strip():
        raise HTTPException(
            status_code=400,
            detail="A photo is required to add a new item to the Scorred catalogue.",
        )

    sku = f"UGC-{uuid.uuid4().hex[:10].upper()}"
    entry = Catalogue(
        sku=sku,
        title=(title or "").strip(),
        norm_title=q_norm,
        # A line picked as Brand ("S.H.Figuarts (Bandai)") keeps its maker on the row,
        # like ingested entries; the line itself lives in fields.brand.
        brand=_row_brand(brand),
        category=cat,
        scale=norm_scale(scale),  # slash form only (§5)
        year=str(release_year) if release_year else None,
        description=(description or "").strip() or None,
        est_retail_price=value or 0,
        thumbnail_url=cover_url.strip(),
        submitted_by=user.id,
        fields=clean_fields(cat, fields),
        # Trust-by-default: live immediately (visibility is `status`), but NEVER
        # self-verified — not even for an admin adding to their own collection.
        # "Scorred Verified" has to mean a human checked the record.
        is_verified=False,
        status="live",
    )
    db.add(entry)
    await db.flush()
    # v9 (founder 2026-12-17): the +50 is paid when Scorred reviews the entry
    # (admin_console.decide approve/edit), not here — so nothing is granted at create.
    return sku, 0, False


def _row_brand(brand: Optional[str]) -> str:
    from app.services.catalogue_fields import LINE_MAKER
    b = (brand or "Unknown").strip()
    return LINE_MAKER.get(b, b)


# ── Display facts for a personal item (QA 2026-08-05 §5/§6) ──────────────────
def clean_fields(category: str, raw: Optional[dict]) -> dict:
    """v9 add-to-database fields → only this category's ids, only listed values (or Other).
    Values the contributor typed that aren't on a list are kept under `_new` so the
    reviewer can see them; the filter value stays "Other" (clean filters)."""
    from app.services.catalogue_fields import OTHER, fields_for
    ids = {f["id"] for f in fields_for(category)}
    out: dict = {}
    new: dict = {}
    for f in fields_for(category):
        v = (raw or {}).get(f["id"])
        if not isinstance(v, str) or not v.strip():
            continue
        v = v.strip()[:120]
        if f["id"] == "set" and category == "tcg":
            out["set"] = v  # data-driven list (founder 2026-12-17)
        elif v in f["options"]:
            out[f["id"]] = v
        else:
            out[f["id"]] = OTHER if OTHER in f["options"] else f["options"][-1]
            new[f["id"]] = v
    for k, v in ((raw or {}).get("_new") or {}).items():
        if isinstance(v, str) and v.strip() and k in ids:
            new[k] = v.strip()[:120]
    if new:
        out["_new"] = new
    return out


def resolved_item_facts(item, cat: Catalogue | None) -> dict:
    """Merge a personal Item with the catalogue entry it links to, for READ paths.

    The schema is already right — `items.sku` → `catalogue.sku` — but the read paths
    weren't using it, so an item added from the Database (which carries a `sku` and no
    `custom_title`, because the add form locks the shared facts) came back with a null
    title and no brand/scale/year. The grid then fell through to the raw SKU code and
    the detail screen looked empty next to the same item on the Database tab.

    Precedence is **the owner's own value first, catalogue as the fallback** — never the
    other way round. A collector who typed their own title or corrected the scale keeps
    it; the catalogue only fills gaps. That also makes this safe to apply everywhere:
    for an item with no SKU, or one whose fields are all set, the output is unchanged.
    """
    year: int | None = item.release_year
    if year is None and cat and cat.year and cat.year.strip().isdigit():
        year = int(cat.year.strip())
    return {
        # Always a renderable string — this is what clients should show.
        "title": item.custom_title or (cat.title if cat else None) or item.sku or "Item",
        "brand": item.brand or (cat.brand if cat else None),
        "scale": item.scale or (cat.scale if cat else None),
        "release_year": year,
        "description": item.description or (cat.description if cat else None),
        "category": item.category or (cat.category if cat else None),
    }
