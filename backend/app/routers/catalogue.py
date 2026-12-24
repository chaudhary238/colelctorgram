import json
import uuid
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import literal, case, select, and_, or_, func

from app.database import get_db
from app.dependencies import get_current_user
from app.models.catalogue import Catalogue, CatalogueComment, CatalogueCommentLike, CatalogueContribution, CatalogueRating
from app.models.item import Item
from app.models.trust import Report
from app.models.user import Follow, User
from app.services.catalogue import norm_title, norm_scale, shared_photos, word_match, MATCH_MEDIUM
from app.services.gamification import award_xp, feed_badge
from app.services.notifications import notify_comment

router = APIRouter(prefix="/catalogue", tags=["catalogue"])


class SubmitCatalogueBody(BaseModel):
    sku: str
    title: str
    brand: str
    category: str
    scale: Optional[str] = None
    year: Optional[str] = None
    est_retail_price: int = 0
    thumbnail_url: Optional[str] = None


def _hit(c: Catalogue, score: float | None = None) -> dict:
    return {
        "sku": c.sku,
        "title": c.title,
        "brand": c.brand,
        "category": c.category,
        "scale": c.scale,
        "year": c.year,
        "description": c.description,
        "est_retail_price": c.est_retail_price,
        "thumbnail_url": c.thumbnail_url,
        # DV6-12 — de-dup search surfaces pending (unreviewed) community entries too,
        # flagged so the UI can badge them; `score` is the fuzzy match strength (0..1).
        # Pending = awaiting Scorred verification (not a visibility gate).
        "pending": not c.is_verified,
        "score": round(score, 3) if score is not None else None,
        # DV6-13 — Official = admin-blessed (a badge, not a gate); everything else is community.
        "is_verified": c.is_verified,
        # v9: two public states. Scorred's own ingested entries (no submitter) count as
        # reviewed (founder 2026-12-17); collector-added ones are pending until reviewed.
        "reviewed": _reviewed(c),
        # v9 public database fields (canonical values; catalogue_fields.json).
        "fields": c.fields or {},
    }


def _reviewed(c: Catalogue) -> bool:
    return bool(c.is_verified or c.submitted_by is None)


@router.get("/popular")
async def popular_catalogue(
    category: Optional[str] = Query(None, description="comma-separated categories to prefer (e.g. user interests)"),
    limit: int = Query(6, le=20),
    db: AsyncSession = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Default "Popular in your interests" suggestions for the Add-to-collection form (DV4-02c).

    Prefers the caller's interest categories when provided, then fills with other approved items.
    """
    cats = [c.strip() for c in category.split(",") if c.strip()] if category else []
    # Visibility is `status` alone (DV6-13). Unverified entries still browse — the
    # tile marks them "Pending verification"; hiding them would make the badge unreachable.
    stmt = select(Catalogue).where(Catalogue.status != "removed")
    if cats:
        stmt = stmt.order_by(Catalogue.category.in_(cats).desc(), Catalogue.est_retail_price.desc())
    else:
        stmt = stmt.order_by(Catalogue.est_retail_price.desc())
    stmt = stmt.limit(limit)
    result = await db.execute(stmt)
    return {"hits": [_hit(c) for c in result.scalars().all()]}


@router.get("/search")
async def search_catalogue(
    q: str = Query(..., min_length=1),
    category: Optional[str] = None,
    brand: Optional[str] = None,
    scale: Optional[str] = None,
    limit: int = Query(10, le=30),
    page: int = Query(1, ge=1, le=20),
    db: AsyncSession = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Central-catalogue de-dup search (DV6-12). Ranks by trigram similarity on the
    normalized title, filtered by category/brand/scale, and INCLUDES pending
    community entries so a second contributor links to an existing entry instead of
    creating a duplicate. Falls back to a substring match so short/partial queries
    still surface obvious hits."""
    q_norm = norm_title(q)
    score = func.similarity(Catalogue.norm_title, q_norm)
    # Word search (founder QA 2026-12-21): spaces/hyphens ignored, word by word, best
    # first — "spiderman" finds "Spider-Man", "2 DLX" still finds DLX entries.
    wm = word_match(q)
    words_ok, words_rank = wm if wm else (literal(False), literal(0))
    stmt = select(Catalogue, score.label("score")).where(
        Catalogue.status != "removed",  # DV6-13 — hide reactively-removed entries
        or_(score >= MATCH_MEDIUM, words_ok),
    )
    if category:
        stmt = stmt.where(Catalogue.category == category)
    if brand:
        stmt = stmt.where(func.lower(Catalogue.brand) == brand.lower())
    if scale:
        stmt = stmt.where(Catalogue.scale == scale)
    # Best matches first (NULL similarity = substring-only hit → last); approved wins ties.
    # Most of the query matched first, then closest title, then reviewed entries.
    # One extra row tells the client whether "Show more" has anything to load.
    stmt = stmt.order_by(words_rank.desc(), score.desc().nullslast(), Catalogue.is_verified.desc(), Catalogue.sku)
    rows = (await db.execute(stmt.offset((page - 1) * limit).limit(limit + 1))).all()
    return {"hits": [_hit(c, s) for c, s in rows[:limit]], "query": q, "page": page, "has_more": len(rows) > limit}


@router.get("/brands")
async def catalogue_brands(
    category: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Distinct brands present in the catalogue (optionally within a category), for
    the brand dropdown. The frontend unions these with its canonical CAT_BRANDS list
    (DV6-12). Includes pending entries so newly-added brands appear immediately."""
    stmt = select(Catalogue.brand).where(Catalogue.brand.isnot(None)).distinct()
    if category:
        stmt = stmt.where(Catalogue.category == category)
    rows = (await db.execute(stmt)).scalars().all()
    brands = sorted({b.strip() for b in rows if b and b.strip()}, key=str.lower)
    return {"brands": brands}


def _categories(category: Optional[str]) -> list[str]:
    """Parse the `category` query param, which accepts a comma-separated LIST (DV7-08 —
    the Database filter panel is multi-select). A single value still works unchanged."""
    return [c.strip() for c in (category or "").split(",") if c.strip()]


@router.get("/scales")
async def catalogue_scales(
    category: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Distinct scales present in the catalogue (optionally within one or more categories),
    for the Database browse filter panel (DV7-02). The frontend unions these with its
    canonical CAT_SCALES list — designer/tcg have no scale, so those come back empty.

    Must stay registered BEFORE /{sku} so the literal path wins the route match.
    """
    stmt = select(Catalogue.scale).where(
        Catalogue.scale.isnot(None), Catalogue.status != "removed"
    ).distinct()
    cats = _categories(category)
    if cats:
        stmt = stmt.where(Catalogue.category.in_(cats))
    rows = (await db.execute(stmt)).scalars().all()
    scales = sorted({s.strip() for s in rows if s and s.strip() and s.strip() != "—"})
    return {"scales": scales}


def _shelf_counts():
    """Sub-selects for "how many collectors own / wishlist each SKU", keyed by sku.

    Owned = on the shelf (owned|preorder). Wishlist = casual demand. `intel` DB
    contributions are unowned seeds and deliberately count as neither — same rule as
    GET /catalogue/{sku}.
    """
    owners = (
        select(Item.sku, func.count(func.distinct(Item.user_id)).label("n"))
        .where(Item.sku.isnot(None), Item.status.in_(["owned", "preorder"]))
        .group_by(Item.sku)
        .subquery()
    )
    wishes = (
        select(Item.sku, func.count(func.distinct(Item.user_id)).label("n"))
        .where(Item.sku.isnot(None), Item.status == "wishlist")
        .group_by(Item.sku)
        .subquery()
    )
    return owners, wishes


async def _viewer_statuses(db: AsyncSession, user_id, skus: list[str]) -> dict[str, str]:
    """{sku: the viewer's own status for it} — owned > preorder > intel > wishlist when
    they hold more than one copy row, matching GET /items/by-sku's priority."""
    if not skus:
        return {}
    priority = {"owned": 0, "preorder": 1, "intel": 2, "wishlist": 3}
    rows = (await db.execute(
        select(Item.sku, Item.status).where(Item.user_id == user_id, Item.sku.in_(skus))
    )).all()
    best: dict[str, str] = {}
    for sku, status in rows:
        cur = best.get(sku)
        if cur is None or priority.get(status, 9) < priority.get(cur, 9):
            best[sku] = status
    return best


@router.get("/browse")
async def browse_catalogue(
    q: Optional[str] = None,
    category: Optional[str] = Query(None, description="one category, or several comma-separated (OR)"),
    brand: Optional[str] = None,
    scale: Optional[str] = None,
    sort: str = Query("owned", pattern="^(owned|wishlisted|newest)$"),
    fields: Optional[str] = Query(None, description='v9 field filters, JSON: {"line": ["Mafex"], "scale": ["1/12"]} — OR within a field, AND across fields'),
    reviewed: bool = False,
    not_owned: bool = False,
    page: int = Query(1, ge=1),
    limit: int = Query(20, le=48),
    db: AsyncSession = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Browse the whole Scorred DB — backs the Database tab's grid (DV7-02).

    Different job from /search: that one is the de-dup "did we already have this?"
    lookup (needs `q`, ranks by trigram similarity, caps at 30). This one is a
    browsable, paginated, sortable listing where `q` is optional and the social
    counts (owned / wishlisted) come back with every row so the grid can rank by
    demand. Reactively-removed entries are hidden; pending community entries are
    included and badged, same as search.

    Must stay registered BEFORE /{sku} so the literal path wins the route match.
    """
    owners, wishes = _shelf_counts()
    owners_n = func.coalesce(owners.c.n, 0)
    wishes_n = func.coalesce(wishes.c.n, 0)

    cats = _categories(category)  # comma-separated = OR across categories (DV7-08)
    wm = word_match(q) if q and q.strip() else None  # same word search as /search
    try:
        raw = json.loads(fields) if fields else {}
        field_filters = {str(k): [str(v) for v in vs] for k, vs in raw.items() if isinstance(vs, list) and vs}
    except (ValueError, AttributeError):
        raise HTTPException(status_code=422, detail="fields must be a JSON object of lists")

    def _filtered(stmt):
        stmt = stmt.where(Catalogue.status != "removed")
        if cats:
            stmt = stmt.where(Catalogue.category.in_(cats))
        if brand:
            stmt = stmt.where(func.lower(Catalogue.brand) == brand.lower())
        if scale:
            stmt = stmt.where(Catalogue.scale == scale)
        for fid, vals in field_filters.items():
            stmt = stmt.where(Catalogue.fields[fid].astext.in_(vals))
        if reviewed:
            stmt = stmt.where(or_(Catalogue.is_verified.is_(True), Catalogue.submitted_by.is_(None)))
        if not_owned and current_user:
            stmt = stmt.where(Catalogue.sku.not_in(
                select(Item.sku).where(Item.user_id == current_user.id, Item.sku.is_not(None), Item.status.in_(("owned", "preorder")))))
        if wm:
            stmt = stmt.where(wm[0])
        return stmt

    total = (await db.execute(
        _filtered(select(func.count()).select_from(Catalogue))
    )).scalar_one()

    stmt = _filtered(
        select(Catalogue, owners_n.label("owners"), wishes_n.label("wishes"))
        .outerjoin(owners, owners.c.sku == Catalogue.sku)
        .outerjoin(wishes, wishes.c.sku == Catalogue.sku)
    )
    if sort == "wishlisted":
        order = [wishes_n.desc(), owners_n.desc()]
    elif sort == "newest":
        # v9 (founder 2026-12-17, reverses QA #15): Newest = release year, newest first;
        # rows without a year go last, newest-added first among equals.
        order = [Catalogue.year.desc().nullslast()]
    else:  # owned — the default "most owned" ranking
        order = [owners_n.desc(), wishes_n.desc()]
    if wm:
        order = [wm[1].desc(), *order]  # a search ranks the best matches first
    stmt = stmt.order_by(*order, Catalogue.created_at.desc()).offset((page - 1) * limit).limit(limit)
    rows = (await db.execute(stmt)).all()

    # The caller's own copy per SKU, so the grid can show "in your collection" and
    # flip the wishlist toggle without an extra request per tile.
    viewer = await _viewer_statuses(db, current_user.id, [c.sku for c, _o, _w in rows])

    return {
        "page": page,
        "limit": limit,
        "total": total,
        "items": [
            {
                **_hit(c),
                "owners_count": o,
                "wishlists_count": w,
                "viewer_status": viewer.get(c.sku),
            }
            for c, o, w in rows
        ],
    }


@router.get("/facets")
async def catalogue_facets(db: AsyncSession = Depends(get_db)):
    """v9 Database chips + TCG sets. `counts` = live entries per category (the short
    count on each category chip). `tcg_sets` = per game, the sets that have entries,
    newest first by their latest release date (founder 2026-12-17: data-driven list)."""
    live = Catalogue.status != "removed"
    counts = dict((await db.execute(
        select(Catalogue.category, func.count()).where(live).group_by(Catalogue.category))).all())
    game = Catalogue.fields["game"].astext
    sset = Catalogue.fields["set"].astext
    latest = func.max(Catalogue.attributes["release_date"].astext)
    rows = (await db.execute(
        select(game, sset, latest, func.count())
        .where(live, Catalogue.category == "tcg", game.is_not(None), sset.is_not(None))
        .group_by(game, sset)
        .order_by(game, latest.desc().nullslast(), func.count().desc())
    )).all()
    sets: dict[str, list[dict]] = {}
    for g, st, _latest, n in rows:
        sets.setdefault(g, []).append({"id": st, "count": n})
    return {"counts": counts, "tcg_sets": sets}


@router.get("/{sku}")
async def get_catalogue_entry(
    sku: str,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Public detail for one Scorred DB entry (the shared library record, not a
    user's item). Backs the web /db/[sku] page: search results navigate here and
    the page carries the actions (add to collection / view your item / report).

    Note: this catch-all GET must stay registered AFTER /popular, /search and
    /brands so those literal paths keep winning the route match.
    """
    entry = (await db.execute(
        select(Catalogue).where(Catalogue.sku == sku, Catalogue.status != "removed")
    )).scalar_one_or_none()
    if not entry:
        raise HTTPException(status_code=404, detail="Entry not found")

    # How many collectors actually have it on the shelf (owned/preorder; wishlist
    # is intent, and `intel` DB contributions are unowned seeds).
    collectors = (await db.execute(
        select(func.count(func.distinct(Item.user_id))).where(
            Item.sku == sku, Item.status.in_(["owned", "preorder"])
        )
    )).scalar_one()
    # Casual demand signal (wishlist taxonomy 2026-07-11) — shown next to the shelf
    # count; ISO posts are the separate ACTIVE-demand signal.
    wishlists = (await db.execute(
        select(func.count(func.distinct(Item.user_id))).where(
            Item.sku == sku, Item.status == "wishlist"
        )
    )).scalar_one()

    # The caller's own copy, if any — same owned > preorder > wishlist priority as
    # GET /items/by-sku so the page can flip its CTA to "view your item".
    rows = (await db.execute(
        select(Item.id, Item.status).where(Item.user_id == current_user.id, Item.sku == sku)
    )).all()
    viewer_item = None
    if rows:
        priority = {"owned": 0, "preorder": 1, "wishlist": 2}
        best = min(rows, key=lambda r: priority.get(r.status, 3))
        viewer_item = {"id": str(best.id), "status": best.status}

    submitted_by_handle = None
    if entry.submitted_by:
        submitted_by_handle = (await db.execute(
            select(User.handle).where(User.id == entry.submitted_by)
        )).scalar_one_or_none()

    # DV8 — catalogue-entry ratings return (v8 item page score block). The avg was
    # previously only ever stated in grey text in the prototype; the web shows the
    # aggregate plus the caller's own stars. Scope: catalogue entries ONLY — the
    # 2026-07-18 removal still stands for user/seller ratings.
    rating_avg, rating_count = await _merged_rating(db, sku)
    my_rating = (await db.execute(
        select(CatalogueRating.rating).where(
            CatalogueRating.sku == sku, CatalogueRating.user_id == current_user.id
        )
    )).scalar_one_or_none()
    photos = await shared_photos(db, {sku: entry.thumbnail_url})

    return {
        **_hit(entry),
        "photos": photos[sku],
        "tone": entry.tone,
        "collectors_count": collectors,
        "wishlists_count": wishlists,
        "viewer_item": viewer_item,
        "submitted_by_handle": submitted_by_handle,
        # v9 credits line: "Added by @x · N contributors ›"
        "contributors_count": await db.scalar(
            select(func.count(func.distinct(CatalogueContribution.user_id))).where(
                CatalogueContribution.sku == entry.sku, CatalogueContribution.status == "accepted")) or 0,
        "rating_avg": round(float(rating_avg), 2) if rating_avg is not None else None,
        "rating_count": rating_count or 0,
        "my_rating": my_rating,
        "created_at": entry.created_at.isoformat() if entry.created_at else None,
    }


@router.get("/{sku}/prices")
async def catalogue_prices(sku: str, db: AsyncSession = Depends(get_db)):
    """v9 item page price strip — every collector's price (one each), never an average.
    See services/catalogue_prices.py for the rules."""
    from app.services.catalogue_prices import price_spread
    paid = case((Item.status == "preorder", func.coalesce(Item.preorder_total, Item.value)), else_=Item.value)
    latest = (
        select(Item.user_id, paid.label("paid"),
               func.row_number().over(partition_by=Item.user_id, order_by=Item.updated_at.desc()).label("rn"))
        .where(Item.sku == sku, Item.status.in_(("owned", "preorder")), Item.value_currency == "INR")
        .subquery()
    )
    prices = (await db.execute(select(latest.c.paid).where(latest.c.rn == 1))).scalars().all()
    est = (await db.execute(select(Catalogue.est_retail_price).where(Catalogue.sku == sku))).scalar_one_or_none()
    if est is None:
        raise HTTPException(status_code=404, detail="Not found")
    return {**price_spread([p or 0 for p in prices]), "est": est or None}


# ── v9 contributions ─────────────────────────────────────────────────────────
CONTRIB_KINDS = ("field", "fix", "photos", "info", "duplicate", "problem", "removal")


class ContributionBody(BaseModel):
    kind: str
    field: Optional[str] = None
    value: Optional[str] = None
    note: Optional[str] = None
    photos: list[str] = []


@router.post("/{sku}/contributions", status_code=201)
async def contribute(sku: str, body: ContributionBody, db: AsyncSession = Depends(get_db), current_user=Depends(get_current_user)):
    """v9 "Contribute to this": every contribution is reviewed; XP + credit on acceptance only."""
    from app.models.catalogue import CatalogueContribution
    from app.services.catalogue_fields import fields_for
    if not current_user:
        raise HTTPException(status_code=401, detail="Sign in to contribute")
    entry = await db.scalar(select(Catalogue).where(Catalogue.sku == sku, Catalogue.status != "removed"))
    if not entry:
        raise HTTPException(status_code=404, detail="Not found")
    if body.kind not in CONTRIB_KINDS:
        raise HTTPException(status_code=422, detail="Unknown contribution type")
    note = (body.note or "").strip()[:280] or None
    value = (body.value or "").strip()[:200] or None
    if body.kind == "field":
        ids = {f["id"] for f in fields_for(entry.category)}
        if body.field not in ids or not value:
            raise HTTPException(status_code=422, detail="Pick a detail and a value")
    elif body.kind == "photos":
        if not body.photos:
            raise HTTPException(status_code=422, detail="Add at least one photo")
    elif not note:
        raise HTTPException(status_code=422, detail="Tell us what to change")
    c = CatalogueContribution(sku=sku, user_id=current_user.id, kind=body.kind, field=body.field if body.kind == "field" else None,
                              value=value, note=note, photos=body.photos[:6] or None)
    db.add(c)
    await db.flush()
    xp = 5 if body.kind in ("duplicate", "problem") else (15 if _reviewed(entry) else 10)
    return {"id": str(c.id), "status": "pending", "xp_on_accept": 0 if body.kind == "removal" else xp}


@router.get("/{sku}/contributors")
async def contributors(sku: str, db: AsyncSession = Depends(get_db)):
    """Who built this entry: the creator first, then accepted contributions (newest first)."""
    from app.models.catalogue import CatalogueContribution
    entry = await db.scalar(select(Catalogue).where(Catalogue.sku == sku))
    if not entry:
        raise HTTPException(status_code=404, detail="Not found")
    creator = await db.get(User, entry.submitted_by) if entry.submitted_by else None
    rows = (await db.execute(
        select(CatalogueContribution, User)
        .join(User, User.id == CatalogueContribution.user_id)
        .where(CatalogueContribution.sku == sku, CatalogueContribution.status == "accepted")
        .order_by(CatalogueContribution.decided_at.desc())
    )).all()
    what = {"field": "Added a detail", "fix": "Fixed details", "photos": "Added photos", "info": "Added missing info",
            "duplicate": "Reported a duplicate", "problem": "Reported a problem"}
    return {
        "added_by": ({"handle": creator.handle, "name": creator.name, "avatar_url": creator.avatar_url} if creator else None),
        "contributions": [
            {"handle": u.handle, "name": u.name, "avatar_url": u.avatar_url,
             "what": what.get(c.kind, "Contributed") + (f": {c.field}" if c.kind == "field" and c.field else ""),
             "at": c.decided_at.isoformat() if c.decided_at else c.created_at.isoformat()}
            for c, u in rows
        ],
        "contributors_count": len({u.id for _c, u in rows}),
    }


async def _own_pending(db: AsyncSession, sku: str, user) -> Catalogue:
    entry = await db.scalar(select(Catalogue).where(Catalogue.sku == sku, Catalogue.status != "removed"))
    if not entry:
        raise HTTPException(status_code=404, detail="Not found")
    if not user or entry.submitted_by != user.id or _reviewed(entry):
        raise HTTPException(status_code=403, detail="Only your own entry, while it's pending review")
    return entry


async def _used_by_others(db: AsyncSession, entry: Catalogue) -> bool:
    from app.models.catalogue import CatalogueContribution
    other_item = await db.scalar(select(func.count()).select_from(Item).where(
        Item.sku == entry.sku, Item.user_id != entry.submitted_by))
    other_contrib = await db.scalar(select(func.count()).select_from(CatalogueContribution).where(
        CatalogueContribution.sku == entry.sku, CatalogueContribution.user_id != entry.submitted_by))
    return bool(other_item or other_contrib)


class OwnEntryEdit(BaseModel):
    title: Optional[str] = None
    brand: Optional[str] = None
    description: Optional[str] = None
    est_retail_price: Optional[int] = None
    fields: Optional[dict] = None


@router.patch("/{sku}/mine")
async def edit_own_entry(sku: str, body: OwnEntryEdit, db: AsyncSession = Depends(get_db), current_user=Depends(get_current_user)):
    """v9: you can edit your own entry while it's pending review."""
    from app.services.catalogue_fields import fields_for
    entry = await _own_pending(db, sku, current_user)
    if body.title is not None and body.title.strip():
        entry.title = body.title.strip()[:200]
    if body.brand is not None and body.brand.strip():
        entry.brand = body.brand.strip()[:120]
    if body.description is not None:
        entry.description = body.description.strip()[:2000] or None
    if body.est_retail_price is not None:
        entry.est_retail_price = max(0, body.est_retail_price)
    if body.fields is not None:
        ids = {f["id"] for f in fields_for(entry.category)}
        entry.fields = {**(entry.fields or {}), **{k: str(v)[:200] for k, v in body.fields.items() if k in ids and v}}
    return {**_hit(entry)}


@router.delete("/{sku}/mine", status_code=204)
async def delete_own_entry(sku: str, db: AsyncSession = Depends(get_db), current_user=Depends(get_current_user)):
    """v9: delete your own pending entry — only while nobody else owns, wishlists or has
    contributed to it (409 → the app offers "Request removal" instead)."""
    entry = await _own_pending(db, sku, current_user)
    if await _used_by_others(db, entry):
        raise HTTPException(status_code=409, detail="Other collectors already use this entry")
    entry.status = "removed"


@router.get("/{sku}/people")
async def catalogue_people(
    sku: str,
    mode: str = Query("owners", pattern="^(owners|wishlist)$"),
    page: int = Query(1, ge=1),
    limit: int = Query(30, le=60),
    db: AsyncSession = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Who owns / has wishlisted this entry (DV7-02, design_v7 DbPeopleList) — the
    Database detail page's shelf-count row is tappable and opens this list.

    People whose collection the caller can't see are left out. Wishlists also respect the
    owner's wishlist privacy: `private` hides them, `followers` only shows people the
    caller follows — same rule as GET /users/{handle}/collection.
    """
    from app.routers.users import _wishlist_hidden  # local import — avoids a router cycle

    entry = (await db.execute(
        select(Catalogue).where(Catalogue.sku == sku, Catalogue.status != "removed")
    )).scalar_one_or_none()
    if not entry:
        raise HTTPException(status_code=404, detail="Entry not found")

    statuses = ["owned", "preorder"] if mode == "owners" else ["wishlist"]
    stmt = (
        select(User)
        .join(Item, Item.user_id == User.id)
        .where(
            Item.sku == sku,
            Item.status.in_(statuses),
            Item.privacy == "public",
            User.is_suspended == False,  # noqa: E712
            # Same rule as users.collection_hidden, in SQL so paging stays correct.
            or_(
                User.id == current_user.id,
                User.privacy_portfolio == "public",
                and_(User.privacy_portfolio == "followers", User.id.in_(
                    select(Follow.following_id).where(
                        Follow.follower_id == current_user.id, Follow.following_type == "user")
                )),
            ),
        )
        .distinct()
        .order_by(User.followers_count.desc())
        .offset((page - 1) * limit)
        .limit(limit)
    )
    users = list((await db.execute(stmt)).scalars().all())

    if mode == "wishlist":
        visible = []
        for u in users:
            if u.id == current_user.id or not await _wishlist_hidden(db, current_user, u):
                visible.append(u)
        users = visible

    followed: set = set()
    if users:
        followed = set((await db.execute(
            select(Follow.following_id).where(
                Follow.follower_id == current_user.id,
                Follow.following_type == "user",
                Follow.following_id.in_([u.id for u in users]),
            )
        )).scalars().all())

    return {
        "page": page,
        "limit": limit,
        "mode": mode,
        "items": [
            {
                "handle": u.handle,
                "name": u.name,
                "avatar_url": u.avatar_url,
                "is_following": u.id in followed,
                "is_me": u.id == current_user.id,
            }
            for u in users
        ],
    }


@router.post("/{sku}/wishlist")
async def toggle_catalogue_wishlist(
    sku: str,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Toggle the caller's wishlist for a catalogue entry (Star action on the Scorred
    DB page — wishlist taxonomy 2026-07-11: casual "might want someday" intent, kept
    in the Saved drawer). Creates/removes a status="wishlist" Item cloned from the
    entry's shared facts; same shape as the per-item toggle in items.py."""
    entry = (await db.execute(
        select(Catalogue).where(Catalogue.sku == sku, Catalogue.status != "removed")
    )).scalar_one_or_none()
    if not entry:
        raise HTTPException(status_code=404, detail="Entry not found")

    owned = (await db.execute(
        select(Item.id).where(
            Item.user_id == current_user.id, Item.sku == sku,
            Item.status.in_(["owned", "preorder"]),
        ).limit(1)
    )).scalar_one_or_none()
    if owned:
        raise HTTPException(status_code=400, detail="Already in your collection")

    existing = (await db.execute(
        select(Item).where(
            Item.user_id == current_user.id, Item.sku == sku, Item.status == "wishlist"
        )
    )).scalars().first()
    if existing:
        await db.delete(existing)
        return {"wishlisted": False}

    year = int(entry.year) if entry.year and entry.year.isdigit() else None
    db.add(Item(
        user_id=current_user.id,
        sku=entry.sku,
        custom_title=entry.title,
        brand=entry.brand,
        scale=entry.scale,
        release_year=year,
        category=entry.category,
        status="wishlist",
        value=entry.est_retail_price or 0,
        privacy="public",
        wishlist_alert_enabled=True,
    ))
    return {"wishlisted": True}


class RateCatalogueBody(BaseModel):
    rating: int


async def _merged_rating(db: AsyncSession, sku: str) -> tuple[float | None, int]:
    """QA follow-up 2026-09-13 — the entry score merges quick star-ratings with
    review-POST stars, one voice per user (a written review overrides the same
    user's quick rating, so rating + reviewing never double-counts)."""
    from app.models.post import Post
    quick_rows = (await db.execute(
        select(CatalogueRating.user_id, CatalogueRating.rating).where(CatalogueRating.sku == sku)
    )).all()
    review_rows = (await db.execute(
        select(Post.user_id, Post.review_rating).where(
            Post.ref_sku == sku, Post.type == "review",
            Post.status == "published", Post.review_rating.isnot(None),
        )
    )).all()
    by_user = {uid: r for uid, r in quick_rows}
    by_user.update({uid: r for uid, r in review_rows})
    count = len(by_user)
    return (sum(by_user.values()) / count) if count else None, count


@router.post("/{sku}/rate")
async def rate_catalogue_entry(
    sku: str,
    body: RateCatalogueBody,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """DV8 — rate a catalogue entry 1-5 (the item page's tappable stars). One
    rating per user per entry, changeable in place; tapping your current score
    again clears it. Returns the fresh aggregate so the score block can update
    without a refetch."""
    if body.rating < 1 or body.rating > 5:
        raise HTTPException(status_code=400, detail="Rating must be 1-5")
    entry = (await db.execute(
        select(Catalogue).where(Catalogue.sku == sku, Catalogue.status != "removed")
    )).scalar_one_or_none()
    if not entry:
        raise HTTPException(status_code=404, detail="Entry not found")

    existing = (await db.execute(
        select(CatalogueRating).where(
            CatalogueRating.sku == sku, CatalogueRating.user_id == current_user.id
        )
    )).scalar_one_or_none()
    if existing and existing.rating == body.rating:
        await db.delete(existing)          # tap your own score again to clear it
        my_rating = None
    elif existing:
        existing.rating = body.rating
        my_rating = body.rating
    else:
        db.add(CatalogueRating(user_id=current_user.id, sku=sku, rating=body.rating))
        my_rating = body.rating
    await db.flush()

    # Same merged math as GET /catalogue/{sku} — review-post stars included.
    avg, count = await _merged_rating(db, sku)
    return {
        "rating_avg": round(float(avg), 2) if avg is not None else None,
        "rating_count": count or 0,
        "my_rating": my_rating,
    }


class CatalogueCommentBody(BaseModel):
    body: str
    parent_id: Optional[uuid.UUID] = None


@router.get("/{sku}/reviews")
async def list_catalogue_reviews(
    sku: str,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """QA #2 — review POSTS tagged to this SKU, for the entry page. Star ratings
    (CatalogueRating) and review posts are separate systems; this surfaces the
    posts so a written review finally shows up on the item it reviews."""
    from app.models.post import Post
    rows = (await db.execute(
        select(Post)
        .where(Post.ref_sku == sku, Post.type == "review", Post.status == "published")
        .order_by(Post.created_at.desc())
        .limit(20)
    )).scalars().all()
    from app.routers.feed import serialize_posts
    return {"items": await serialize_posts(db, list(rows), current_user)}


@router.get("/{sku}/comments")
async def list_catalogue_comments(
    sku: str,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """DV8-18 — the item page's comment thread on a catalogue entry (same
    pattern as a post's comments: flat list, parent_id for one reply level)."""
    rows = (await db.execute(
        select(CatalogueComment, User)
        .join(User, User.id == CatalogueComment.user_id)
        .where(CatalogueComment.sku == sku)
        .order_by(CatalogueComment.created_at.asc())
    )).all()
    # v8 Cards.jsx :356 — per-comment hearts; both aggregates batched (one query
    # each for the whole thread, not per row).
    ids = [c.id for c, _ in rows]
    likes_by_id: dict = {}
    liked_ids: set = set()
    if ids:
        likes_by_id = dict((await db.execute(
            select(CatalogueCommentLike.comment_id, func.count())
            .where(CatalogueCommentLike.comment_id.in_(ids))
            .group_by(CatalogueCommentLike.comment_id)
        )).all())
        liked_ids = set((await db.execute(
            select(CatalogueCommentLike.comment_id).where(
                CatalogueCommentLike.comment_id.in_(ids),
                CatalogueCommentLike.user_id == current_user.id,
            )
        )).scalars().all())
    return {"comments": [
        {
            "id": str(c.id),
            "parent_id": str(c.parent_id) if c.parent_id else None,
            "body": c.body,
            "handle": u.handle,
            "name": u.name,
            "avatar_url": u.avatar_url,
            "is_mine": u.id == current_user.id,
            "likes_count": likes_by_id.get(c.id, 0),
            "is_liked": c.id in liked_ids,
            # v8 :325 — the rewards badge pill beside the commenter's name.
            "badge": feed_badge(u),
            "created_at": c.created_at.isoformat(),
        }
        for c, u in rows
    ]}


@router.post("/{sku}/comments", status_code=201)
async def add_catalogue_comment(
    sku: str,
    body: CatalogueCommentBody,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(get_current_user),
):
    text = body.body.strip()
    if not text:
        raise HTTPException(status_code=422, detail="Comment can't be empty")
    entry = (await db.execute(
        select(Catalogue).where(Catalogue.sku == sku, Catalogue.status != "removed")
    )).scalar_one_or_none()
    if not entry:
        raise HTTPException(status_code=404, detail="Entry not found")
    # Same threading as post comments: answering a reply files under its top-level
    # comment, and the reply's author is the one notified.
    parent_id = reply_to_id = None
    if body.parent_id:
        target = (await db.execute(
            select(CatalogueComment).where(
                CatalogueComment.id == body.parent_id, CatalogueComment.sku == sku
            )
        )).scalar_one_or_none()
        if not target:
            raise HTTPException(status_code=404, detail="Parent comment not found")
        parent_id = target.parent_id or target.id
        reply_to_id = target.user_id
    comment = CatalogueComment(sku=sku, user_id=current_user.id, parent_id=parent_id, body=text)
    db.add(comment)
    await notify_comment(
        db, actor_id=current_user.id, text=text, ref_type="catalogue", ref_id=sku,
        reply_to_id=reply_to_id,
    )
    await db.flush()
    # Same earn action as post comments (+10, per-day cap; deduped per comment).
    await award_xp(db, current_user, "comment", ref_id=str(comment.id), ref_type="catalogue_comment")
    return {
        "id": str(comment.id),
        "parent_id": str(comment.parent_id) if comment.parent_id else None,
        "body": comment.body,
        "handle": current_user.handle,
        "name": current_user.name,
        "avatar_url": current_user.avatar_url,
        "is_mine": True,
        "likes_count": 0,
        "is_liked": False,
        "badge": feed_badge(current_user),
        "created_at": comment.created_at.isoformat(),
    }


class EditCatalogueCommentBody(BaseModel):
    body: str


@router.patch("/{sku}/comments/{comment_id}")
async def edit_catalogue_comment(
    sku: str,
    comment_id: uuid.UUID,
    body: EditCatalogueCommentBody,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """v8 Cards.jsx :333 — the ··· menu edits your own comment in place."""
    text = body.body.strip()
    if not text:
        raise HTTPException(status_code=422, detail="Comment can't be empty")
    comment = (await db.execute(
        select(CatalogueComment).where(
            CatalogueComment.id == comment_id, CatalogueComment.sku == sku,
            CatalogueComment.user_id == current_user.id,
        )
    )).scalar_one_or_none()
    if not comment:
        raise HTTPException(status_code=404, detail="Comment not found")
    comment.body = text
    return {"id": str(comment.id), "body": comment.body}


@router.delete("/{sku}/comments/{comment_id}", status_code=204)
async def delete_catalogue_comment(
    sku: str,
    comment_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """v8 Cards.jsx :336 — delete your own comment (replies cascade via FK)."""
    comment = (await db.execute(
        select(CatalogueComment).where(
            CatalogueComment.id == comment_id, CatalogueComment.sku == sku,
            CatalogueComment.user_id == current_user.id,
        )
    )).scalar_one_or_none()
    if not comment:
        raise HTTPException(status_code=404, detail="Comment not found")
    await db.delete(comment)


@router.post("/{sku}/comments/{comment_id}/like")
async def toggle_catalogue_comment_like(
    sku: str,
    comment_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """v8 Cards.jsx :356 — heart toggle; returns the fresh aggregate."""
    exists = (await db.execute(
        select(CatalogueComment.id).where(
            CatalogueComment.id == comment_id, CatalogueComment.sku == sku
        )
    )).scalar_one_or_none()
    if not exists:
        raise HTTPException(status_code=404, detail="Comment not found")
    like = (await db.execute(
        select(CatalogueCommentLike).where(
            CatalogueCommentLike.comment_id == comment_id,
            CatalogueCommentLike.user_id == current_user.id,
        )
    )).scalar_one_or_none()
    if like:
        await db.delete(like)
        liked = False
    else:
        db.add(CatalogueCommentLike(comment_id=comment_id, user_id=current_user.id))
        liked = True
    await db.flush()
    count = (await db.execute(
        select(func.count()).select_from(CatalogueCommentLike)
        .where(CatalogueCommentLike.comment_id == comment_id)
    )).scalar_one()
    return {"is_liked": liked, "likes_count": count}


class ReportCatalogueBody(BaseModel):
    reason: str
    notes: Optional[str] = None


@router.post("/{sku}/report", status_code=201)
async def report_catalogue(
    sku: str,
    body: ReportCatalogueBody,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """Reactive moderation (DV6-13): flag a catalogue entry (wrong info, duplicate,
    bad/NSFW image, counterfeit…). Goes to the admin reports queue; the entry stays
    live until an admin acts. Deduped per (reporter, sku)."""
    entry = (await db.execute(select(Catalogue).where(Catalogue.sku == sku))).scalar_one_or_none()
    if not entry:
        raise HTTPException(status_code=404, detail="Item not found")
    existing = (await db.execute(
        select(Report).where(
            Report.reporter_id == current_user.id,
            Report.target_type == "catalogue",
            Report.target_ref == sku,
            Report.status == "pending",
        )
    )).scalar_one_or_none()
    if existing:
        return {"id": str(existing.id), "already_reported": True}
    report = Report(
        reporter_id=current_user.id,
        target_type="catalogue",
        target_ref=sku,
        reason=body.reason.strip() or "unspecified",
        notes=(body.notes or "").strip() or None,
        status="pending",
    )
    db.add(report)
    await db.flush()
    return {"id": str(report.id), "already_reported": False}


@router.post("", status_code=201)
async def submit_catalogue(
    body: SubmitCatalogueBody,
    db: AsyncSession = Depends(get_db),
    current_user=Depends(get_current_user),
):
    existing = await db.execute(select(Catalogue).where(Catalogue.sku == body.sku))
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=409, detail="SKU already exists")

    item = Catalogue(
        sku=body.sku,
        title=body.title,
        norm_title=norm_title(body.title),
        brand=body.brand,
        category=body.category,
        scale=norm_scale(body.scale),  # slash form only (§5)
        year=body.year,
        est_retail_price=body.est_retail_price,
        thumbnail_url=body.thumbnail_url,
        submitted_by=current_user.id,
        # Never self-verify on create — verification is an admin action (see model).
        is_verified=False,
    )
    db.add(item)
    await db.flush()
    # DV6-02 — first collector to add this item to the shared DB earns +50 XP.
    # Deduped per item (ref_id) so re-submits never double-award.
    await award_xp(db, current_user, "db_new", ref_id=item.sku, ref_type="catalogue")
    return {"sku": item.sku, "pending_verification": not item.is_verified}
