import asyncio
import uuid
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, or_, update, delete
from sqlalchemy.dialects.postgresql import insert as pg_insert

from app.database import get_db
from app.dependencies import get_current_user
from app.models.listing import Listing, ListingSave, ListingLike, ListingQuestion, ListingPriceVote
from app.services.moderation import maybe_flag_price_anomaly
from app.services.notifications import notify
from app.models.item import Item, ItemPhoto
from app.models.catalogue import Catalogue, CatalogueRating
from app.models.user import User
from app.models.deal import Vouch
from app.workers.tasks import dispatch_wishlist_notifications
from app.services.ratelimit import rate_limit_user

_bg_tasks: set = set()

router = APIRouter(prefix="/listings", tags=["listings"])


class CreateListingBody(BaseModel):
    item_id: uuid.UUID
    price: int  # minor units of `currency`
    currency: str = "INR"
    condition: str
    condition_notes: Optional[str] = None
    qty: int = 1
    trade_willing: bool = False
    ships_from_city: Optional[str] = None
    ships_nationwide: bool = True
    shipping_cost: int = 0
    notes: Optional[str] = None
    terms: list[str] = []


class UpdateListingBody(BaseModel):
    price: Optional[int] = None
    status: Optional[str] = None
    notes: Optional[str] = None
    condition_notes: Optional[str] = None
    # v8 AddListing :407-420 — the edit form saves every listing term, not just price:
    # condition grade, currency and the shipping/returns term flags.
    condition: Optional[str] = None
    currency: Optional[str] = None
    terms: Optional[list[str]] = None


@router.post("", status_code=status.HTTP_201_CREATED,
             dependencies=[Depends(rate_limit_user("listing"))])  # B-68
async def create_listing(
    body: CreateListingBody,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    item_result = await db.execute(
        select(Item).where(Item.id == body.item_id, Item.user_id == current_user.id)
    )
    item = item_result.scalar_one_or_none()
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")
    # QA2 — you can only sell what you actually own. Pre-orders (not yet in hand),
    # wishlist entries and DB contributions can't be listed for sale.
    if item.status != "owned":
        raise HTTPException(
            status_code=422,
            detail="Only items you own can be listed — a pre-order can be listed once it arrives.",
        )
    # DF-17: web Sell is allowed (founder decision) — verified is now an optional
    # badge a seller can earn later (live in-app photo), not a precondition to list.

    listing = Listing(
        item_id=item.id,
        seller_id=current_user.id,
        sku=item.sku,
        price=body.price,
        currency=body.currency,
        condition=body.condition,
        condition_notes=body.condition_notes,
        qty=body.qty,
        trade_willing=body.trade_willing,
        ships_from_city=body.ships_from_city,
        ships_nationwide=body.ships_nationwide,
        shipping_cost=body.shipping_cost,
        notes=body.notes,
        terms=body.terms,
    )
    db.add(listing)
    item.is_listed = True
    # B-75 — atomic increment
    await db.execute(
        update(User).where(User.id == current_user.id)
        .values(active_listings_count=User.active_listings_count + 1)
    )
    await db.flush()
    # Admin console auto-flag: priced far below the database estimate.
    if listing.currency == "INR":
        await maybe_flag_price_anomaly(db, listing_id=listing.id, sku=listing.sku, price=listing.price)
    task = asyncio.create_task(dispatch_wishlist_notifications(str(listing.id)))
    _bg_tasks.add(task)
    task.add_done_callback(_bg_tasks.discard)
    return {"id": str(listing.id)}


@router.get("")
async def browse_listings(
    page: int = Query(1, ge=1),
    limit: int = Query(24, le=60),
    q: Optional[str] = None,
    category: Optional[list[str]] = Query(None),
    condition: Optional[list[str]] = Query(None),
    min_price: Optional[int] = None,
    max_price: Optional[int] = None,
    trade: Optional[bool] = None,
    ship: Optional[bool] = None,
    saved: bool = False,
    liked: bool = False,
    mine: bool = False,
    sort: str = "new",
    db: AsyncSession = Depends(get_db),
    viewer: User = Depends(get_current_user),
):
    # Joins let us search/filter on the item + catalogue + seller (one row per listing).
    category_expr = func.coalesce(Catalogue.category, Item.category)
    title_expr = func.coalesce(Catalogue.title, Item.custom_title, Listing.sku)
    base = (
        select(Listing)
        .join(Item, Listing.item_id == Item.id)
        .outerjoin(Catalogue, Listing.sku == Catalogue.sku)
        .join(User, Listing.seller_id == User.id)
        .where(Listing.status == "available")
    )

    if q:
        like = f"%{q.strip()}%"
        base = base.where(or_(
            title_expr.ilike(like),
            Item.brand.ilike(like),
            User.handle.ilike(like),
            User.name.ilike(like),
        ))
    if category:
        base = base.where(or_(*[category_expr.ilike(f"%{c}%") for c in category]))
    if condition:
        base = base.where(Listing.condition.in_(condition))
    if min_price is not None:
        base = base.where(Listing.price >= min_price)
    if max_price is not None:
        base = base.where(Listing.price <= max_price)
    if trade is not None:
        base = base.where(Listing.trade_willing == trade)
    if ship:
        base = base.where(Listing.terms.any("Shipping included"))
    if saved:
        if not viewer:
            return {"page": page, "limit": limit, "total": 0, "has_more": False, "items": []}
        base = base.where(Listing.id.in_(
            select(ListingSave.listing_id).where(ListingSave.user_id == viewer.id)
        ))
    # QA 2026-08-04 §6 — Market's "your list" filter is LIKES, not saves. Because the
    # base query is already pinned to status == "available", a like drops off this list
    # the moment the listing sells or closes: it lives exactly as long as the listing.
    if liked:
        if not viewer:
            return {"page": page, "limit": limit, "total": 0, "has_more": False, "items": []}
        base = base.where(Listing.id.in_(
            select(ListingLike.listing_id).where(ListingLike.user_id == viewer.id)
        ))

    # v9 Market "Listed by me" — server-side so paging, the result count and the filter
    # sheet's live "Show N listings" are all correct (was a client pass over fetched pages).
    if mine:
        if not viewer:
            return {"page": page, "limit": limit, "total": 0, "has_more": False, "items": []}
        base = base.where(Listing.seller_id == viewer.id)

    total = (await db.execute(select(func.count()).select_from(base.subquery()))).scalar_one()

    order = {
        "low": Listing.price.asc(),
        "high": Listing.price.desc(),
        "liked": Listing.likes_count.desc(),
        "saved": Listing.saves_count.desc(),   # legacy key — no UI points at it any more
        "watched": Listing.watching_count.desc(),
    }.get(sort, Listing.created_at.desc())

    stmt = base.order_by(order).offset((page - 1) * limit).limit(limit)
    result = await db.execute(stmt)
    listings = result.scalars().all()

    enriched = await _enrich_listings(listings, db, viewer)
    has_more = (page - 1) * limit + len(listings) < total
    return {"page": page, "limit": limit, "total": total, "has_more": has_more, "items": enriched}


@router.get("/{listing_id}")
async def get_listing(
    listing_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    viewer: User = Depends(get_current_user),
):
    result = await db.execute(select(Listing).where(Listing.id == listing_id))
    listing = result.scalar_one_or_none()
    if not listing:
        raise HTTPException(status_code=404, detail="Listing not found")
    # B-70 — taken down by moderation: gone for everyone but the seller
    if listing.status == "removed" and listing.seller_id != viewer.id:
        raise HTTPException(status_code=404, detail="Listing not found")
    enriched = await _enrich_listings([listing], db, viewer)
    d = enriched[0]
    d["price_votes"] = await _price_vote_summary(listing_id, db, viewer, seller_id=listing.seller_id)

    # Detail-only extras (DV8 audit §5#25/#26/#30/#31) — kept off the browse
    # payload so list pages stay at their current query count.
    seller_country = await db.scalar(select(User.country).where(User.id == listing.seller_id))
    d["seller_country"] = seller_country
    d["seller_replies"] = await _seller_reply_rate(db, listing.seller_id)
    d["catalogue_rating"] = None
    d["catalogue_owners"] = 0
    d["catalogue_desc"] = None
    if listing.sku:
        avg, cnt = (await db.execute(
            select(func.avg(CatalogueRating.rating), func.count())
            .where(CatalogueRating.sku == listing.sku)
        )).one()
        if cnt:
            d["catalogue_rating"] = {"avg": round(float(avg), 1), "count": cnt}
        # Owners = shelf copies (owned|preorder), same rule as the catalogue grid.
        d["catalogue_owners"] = (await db.scalar(
            select(func.count()).select_from(Item).where(
                Item.sku == listing.sku, Item.status.in_(["owned", "preorder"])
            )
        )) or 0
        d["catalogue_desc"] = await db.scalar(
            select(Catalogue.description).where(Catalogue.sku == listing.sku)
        )
    return d


@router.patch("/{listing_id}")
async def update_listing(
    listing_id: uuid.UUID,
    body: UpdateListingBody,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(
        select(Listing).where(Listing.id == listing_id, Listing.seller_id == current_user.id)
    )
    listing = result.scalar_one_or_none()
    if not listing:
        raise HTTPException(status_code=404, detail="Listing not found")
    old_status = listing.status
    old_price = listing.price
    for field, value in body.model_dump(exclude_none=True).items():
        setattr(listing, field, value)

    # C-06 (MK-09): alert the collectors watching this listing when its price drops or
    # it sells. Gated by each recipient's `price_drops` toggle (see NOTIF_KIND_PREF).
    # QA 2026-08-04 §6 — the audience is now LIKERS: listing "save" was retired from
    # the UI, so ListingSave has no way to grow and would notify nobody.
    price_dropped = body.price is not None and listing.price < old_price
    if price_dropped and listing.currency == "INR":
        await maybe_flag_price_anomaly(db, listing_id=listing.id, sku=listing.sku, price=listing.price)
    just_sold = old_status != "sold" and listing.status == "sold"
    if price_dropped or just_sold:
        label = listing.sku or "A listing you liked"
        liker_ids = (await db.execute(
            select(ListingLike.user_id).where(ListingLike.listing_id == listing_id)
        )).scalars().all()
        for uid in liker_ids:
            if uid == current_user.id:
                continue  # the seller is (implausibly) also a liker — don't self-notify
            if price_dropped:
                await notify(
                    db, user_id=uid, kind="price_drop", title="Price drop",
                    body=f"{label} dropped to ₹{listing.price // 100:,}.",
                    ref_type="listing", ref_id=str(listing.id),
                )
            if just_sold:
                await notify(
                    db, user_id=uid, kind="listing_sold", title="Saved listing sold",
                    body=f"{label} has been marked sold.",
                    ref_type="listing", ref_id=str(listing.id),
                )

    # B-75 — keep the seller's active-listings counter honest on status transitions
    # (was never decremented on sold/closed at all). "available" is the only status
    # that counts; sellers can't set "removed" (admin takedown owns that value).
    # DV8-13 — "reserved" retired (a step nobody used): a seller-set status is now
    # available | sold | closed only.
    if body.status is not None and body.status not in ("available", "sold", "closed"):
        raise HTTPException(status_code=422, detail="Invalid status")
    if old_status == "available" and listing.status != "available":
        await db.execute(
            update(User).where(User.id == current_user.id)
            .values(active_listings_count=func.greatest(User.active_listings_count - 1, 0))
        )
        # QA #3/#4 — closing (not just selling) must clear the item's Listed flag,
        # or the item page keeps "listed" state forever and re-listing is blocked.
        if listing.item_id:
            await db.execute(
                update(Item).where(Item.id == listing.item_id, Item.user_id == current_user.id)
                .values(is_listed=False)
            )
    # DV8 sold state — marking the LISTING sold stamps the copy itself, so the
    # item page/tiles read one truth (item.sold_at) for on- and off-platform sales.
    if just_sold and listing.item_id:
        await db.execute(
            update(Item).where(Item.id == listing.item_id, Item.user_id == current_user.id)
            .values(sold_at=func.now(), sold_price=listing.price, is_listed=False)
        )
    elif old_status != "available" and listing.status == "available":
        await db.execute(
            update(User).where(User.id == current_user.id)
            .values(active_listings_count=User.active_listings_count + 1)
        )
    enriched = await _enrich_listings([listing], db, current_user)
    return enriched[0]


@router.post("/{listing_id}/save", status_code=204)
async def toggle_save(
    listing_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    listing_result = await db.execute(select(Listing).where(Listing.id == listing_id))
    listing = listing_result.scalar_one_or_none()
    if not listing:
        raise HTTPException(status_code=404, detail="Listing not found")

    # B-75/B-76 — race-safe toggle: row op decides, counter moves atomically in SQL
    removed = await db.execute(
        delete(ListingSave).where(
            ListingSave.user_id == current_user.id,
            ListingSave.listing_id == listing_id,
        )
    )
    if removed.rowcount:
        await db.execute(
            update(Listing).where(Listing.id == listing_id)
            .values(saves_count=func.greatest(Listing.saves_count - 1, 0))
        )
    else:
        inserted = await db.execute(
            pg_insert(ListingSave).values(user_id=current_user.id, listing_id=listing_id)
            .on_conflict_do_nothing()
        )
        if inserted.rowcount:
            await db.execute(
                update(Listing).where(Listing.id == listing_id)
                .values(saves_count=Listing.saves_count + 1)
            )


@router.post("/{listing_id}/like", status_code=204)
async def toggle_like(
    listing_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Public like on a listing (taxonomy 2026-07-11: Heart = like on posts AND
    listings; the old market heart was the save action, now the Bookmark)."""
    listing = (await db.execute(select(Listing).where(Listing.id == listing_id))).scalar_one_or_none()
    if not listing:
        raise HTTPException(status_code=404, detail="Listing not found")

    # B-75/B-76 — race-safe toggle (same shape as /save)
    removed = await db.execute(
        delete(ListingLike).where(
            ListingLike.user_id == current_user.id,
            ListingLike.listing_id == listing_id,
        )
    )
    if removed.rowcount:
        await db.execute(
            update(Listing).where(Listing.id == listing_id)
            .values(likes_count=func.greatest(Listing.likes_count - 1, 0))
        )
    else:
        inserted = await db.execute(
            pg_insert(ListingLike).values(user_id=current_user.id, listing_id=listing_id)
            .on_conflict_do_nothing()
        )
        if not inserted.rowcount:
            return  # concurrent request already liked
        await db.execute(
            update(Listing).where(Listing.id == listing_id)
            .values(likes_count=Listing.likes_count + 1)
        )
        if listing.seller_id != current_user.id:
            await notify(
                db,
                user_id=listing.seller_id,
                actor_id=current_user.id,
                kind="like",
                title="New like",
                body="liked your listing.",
                ref_type="listing",
                ref_id=str(listing.id),
            )


class AskQuestionBody(BaseModel):
    body: str


class AnswerQuestionBody(BaseModel):
    answer: str


@router.get("/{listing_id}/questions")
async def list_questions(
    listing_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    viewer: User = Depends(get_current_user),
):
    result = await db.execute(
        select(ListingQuestion)
        .where(ListingQuestion.listing_id == listing_id)
        .order_by(ListingQuestion.created_at.desc())
    )
    questions = result.scalars().all()
    if not questions:
        return {"questions": []}

    asker_ids = list({q.asker_id for q in questions})
    askers_result = await db.execute(select(User).where(User.id.in_(asker_ids)))
    askers = {u.id: u for u in askers_result.scalars().all()}

    out = []
    for q in questions:
        asker = askers.get(q.asker_id)
        out.append({
            "id": str(q.id),
            "body": q.body,
            "answer": q.answer,
            "answered_at": q.answered_at.isoformat() if q.answered_at else None,
            "asker_handle": asker.handle if asker else None,
            "asker_name": asker.name if asker else None,
            "asker_avatar_url": asker.avatar_url if asker else None,
            "is_mine": bool(viewer and asker and viewer.id == asker.id),
            "created_at": q.created_at.isoformat(),
        })
    return {"questions": out}


@router.post("/{listing_id}/questions", status_code=status.HTTP_201_CREATED)
async def ask_question(
    listing_id: uuid.UUID,
    body: AskQuestionBody,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    text = body.body.strip()
    if not text:
        raise HTTPException(status_code=400, detail="Question cannot be empty")
    listing_result = await db.execute(select(Listing).where(Listing.id == listing_id))
    listing = listing_result.scalar_one_or_none()
    if not listing:
        raise HTTPException(status_code=404, detail="Listing not found")

    question = ListingQuestion(listing_id=listing_id, asker_id=current_user.id, body=text)
    db.add(question)
    await db.flush()
    return {
        "id": str(question.id),
        "body": question.body,
        "answer": None,
        "answered_at": None,
        "asker_handle": current_user.handle,
        "asker_name": current_user.name,
        "asker_avatar_url": current_user.avatar_url,
        "is_mine": True,
        "created_at": question.created_at.isoformat(),
    }


@router.post("/{listing_id}/questions/{question_id}/answer")
async def answer_question(
    listing_id: uuid.UUID,
    question_id: uuid.UUID,
    body: AnswerQuestionBody,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    text = body.answer.strip()
    if not text:
        raise HTTPException(status_code=400, detail="Answer cannot be empty")
    listing_result = await db.execute(select(Listing).where(Listing.id == listing_id))
    listing = listing_result.scalar_one_or_none()
    if not listing:
        raise HTTPException(status_code=404, detail="Listing not found")
    if listing.seller_id != current_user.id:
        raise HTTPException(status_code=403, detail="Only the seller can answer")

    q_result = await db.execute(
        select(ListingQuestion).where(
            ListingQuestion.id == question_id, ListingQuestion.listing_id == listing_id
        )
    )
    question = q_result.scalar_one_or_none()
    if not question:
        raise HTTPException(status_code=404, detail="Question not found")
    question.answer = text
    question.answered_at = datetime.now(timezone.utc)
    return {"id": str(question.id), "answer": question.answer, "answered_at": question.answered_at.isoformat()}


class PriceVoteBody(BaseModel):
    vote: Optional[str] = None  # low | fair | high — None clears the vote (v8 ListingView.jsx:275)


async def _seller_reply_rate(db: AsyncSession, seller_id: uuid.UUID) -> Optional[str]:
    """Trust-row "Replies" (v8 shared.jsx:499-516 — Vouches · Replies · Joined):
    the share of Q&A questions across this seller's listings that got an answer.
    Null under 3 questions — too little signal to print a percentage."""
    answered, total = (await db.execute(
        select(
            func.count().filter(ListingQuestion.answer.isnot(None)),
            func.count(),
        )
        .select_from(ListingQuestion)
        .join(Listing, Listing.id == ListingQuestion.listing_id)
        .where(Listing.seller_id == seller_id)
    )).one()
    if not total or total < 3:
        return None
    return f"{round(100 * answered / total)}%"


async def _price_vote_summary(
    listing_id: uuid.UUID, db: AsyncSession, viewer: Optional[User],
    seller_id: Optional[uuid.UUID] = None,
) -> dict:
    """DV8 §5 — the split is SELLER-ONLY intel. Published percentages would anchor
    every subsequent buyer's price expectation, so a non-seller viewer gets only
    their own vote back (counts/total nulled) — the aggregate must not even ride
    the payload for the network tab to read."""
    my_vote = None
    if viewer:
        mine = await db.execute(
            select(ListingPriceVote.vote).where(
                ListingPriceVote.listing_id == listing_id, ListingPriceVote.user_id == viewer.id
            )
        )
        my_vote = mine.scalar_one_or_none()

    is_seller = bool(viewer and seller_id and viewer.id == seller_id)
    if not is_seller:
        return {"low": None, "fair": None, "high": None, "total": None, "my_vote": my_vote}

    rows = await db.execute(
        select(ListingPriceVote.vote, func.count())
        .where(ListingPriceVote.listing_id == listing_id)
        .group_by(ListingPriceVote.vote)
    )
    counts = {"low": 0, "fair": 0, "high": 0}
    for vote, n in rows.all():
        if vote in counts:
            counts[vote] = n
    return {**counts, "total": sum(counts.values()), "my_vote": my_vote}


@router.post("/{listing_id}/price-vote")
async def price_vote(
    listing_id: uuid.UUID,
    body: PriceVoteBody,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if body.vote is not None and body.vote not in ("low", "fair", "high"):
        raise HTTPException(status_code=400, detail="vote must be low|fair|high or null to clear")
    listing_result = await db.execute(select(Listing).where(Listing.id == listing_id))
    listing = listing_result.scalar_one_or_none()
    if not listing:
        raise HTTPException(status_code=404, detail="Listing not found")
    if listing.seller_id == current_user.id:
        raise HTTPException(status_code=400, detail="You can't vote on your own listing")

    existing = await db.execute(
        select(ListingPriceVote).where(
            ListingPriceVote.listing_id == listing_id, ListingPriceVote.user_id == current_user.id
        )
    )
    vote = existing.scalar_one_or_none()

    # v8 ListingView.jsx:275 — "Change" clears the vote server-side; the picker
    # reopens with nothing counted until a new verdict lands.
    if body.vote is None:
        if vote:
            await db.delete(vote)
            await db.flush()
        return await _price_vote_summary(listing_id, db, current_user, seller_id=listing.seller_id)

    changed = vote is None or vote.vote != body.vote
    if vote:
        vote.vote = body.vote
    else:
        db.add(ListingPriceVote(user_id=current_user.id, listing_id=listing_id, vote=body.vote))
    await db.flush()
    # DV8 §5 — the seller hears about every vote that lands. actor_id stays None:
    # they see the split, never who voted.
    if changed:
        await notify(
            db,
            user_id=listing.seller_id,
            kind="price_vote",
            title="Price feedback on your listing",
            # QA #10 — Listing has no title column (it's derived at serialise time);
            # listing.title raised AttributeError here, rolling back EVERY vote.
            body=f'A collector weighed in on "{listing.sku or "your listing"}" — open the listing to see the split.',
            ref_type="listing",
            ref_id=str(listing.id),
        )
    return await _price_vote_summary(listing_id, db, current_user, seller_id=listing.seller_id)


async def _enrich_listings(listings: list[Listing], db: AsyncSession, viewer: Optional[User] = None) -> list[dict]:
    if not listings:
        return []

    seller_ids = list({l.seller_id for l in listings})
    item_ids = list({l.item_id for l in listings})
    skus = list({l.sku for l in listings if l.sku})

    sellers_result = await db.execute(select(User).where(User.id.in_(seller_ids)))
    sellers = {u.id: u for u in sellers_result.scalars().all()}

    # Vouches received per seller (DF-29b "Vouched by N" on the market card).
    # Read-only count over the existing vouches table — the give/request flow
    # stays decision-gated (DF-36a).
    vouch_rows = await db.execute(
        select(Vouch.to_user_id, func.count(Vouch.id))
        .where(Vouch.to_user_id.in_(seller_ids))
        .group_by(Vouch.to_user_id)
    )
    vouches_by_seller = dict(vouch_rows.all())

    items_result = await db.execute(select(Item).where(Item.id.in_(item_ids)))
    items = {i.id: i for i in items_result.scalars().all()}

    # Real uploaded photos (DF-17) — grouped by item, ordered oldest→newest so the
    # first photo the seller added is the cover. QA 2026-09-14: ALL of the item's
    # photos, not just is_public ones — uploads default PRIVATE (DV6-13), so every
    # fresh listing rendered blank. Listing an item is the seller's explicit
    # "show buyers this copy" (the sell form presents these photos as the
    # listing's); the is_public flag keeps gating profile/DB surfaces only.
    photos_result = await db.execute(
        select(ItemPhoto)
        .where(ItemPhoto.item_id.in_(item_ids))
        .order_by(ItemPhoto.uploaded_at)
    )
    photos_by_item: dict = {}
    for p in photos_result.scalars().all():
        photos_by_item.setdefault(p.item_id, []).append(p.url)

    cats_result = await db.execute(select(Catalogue).where(Catalogue.sku.in_(skus))) if skus else None
    cats = {c.sku: c for c in (cats_result.scalars().all() if cats_result else [])}

    # Which of these listings has the viewer saved / liked?
    saved_ids: set = set()
    liked_ids: set = set()
    if viewer:
        listing_ids = [l.id for l in listings]
        saves_result = await db.execute(
            select(ListingSave.listing_id).where(
                ListingSave.user_id == viewer.id,
                ListingSave.listing_id.in_(listing_ids),
            )
        )
        saved_ids = set(saves_result.scalars().all())
        likes_result = await db.execute(
            select(ListingLike.listing_id).where(
                ListingLike.user_id == viewer.id,
                ListingLike.listing_id.in_(listing_ids),
            )
        )
        liked_ids = set(likes_result.scalars().all())

    # Which of these listings' underlying item the viewer has wishlisted (DF-24):
    # a status="wishlist" Item the viewer owns, matched by sku when present else
    # custom_title — the same rule as POST /items/{id}/wishlist. Powers the
    # MarketCard wishlist bookmark (distinct from the per-listing save heart).
    wl_skus: set = set()
    wl_titles: set = set()
    if viewer:
        wl_result = await db.execute(
            select(Item.sku, Item.custom_title).where(
                Item.user_id == viewer.id, Item.status == "wishlist"
            )
        )
        for sku, title in wl_result.all():
            if sku:
                wl_skus.add(sku)
            elif title:
                wl_titles.add(title)

    out = []
    for l in listings:
        seller = sellers.get(l.seller_id)
        item = items.get(l.item_id)
        if l.sku:
            is_wishlisted = l.sku in wl_skus
        elif item and item.custom_title:
            is_wishlisted = item.custom_title in wl_titles
        else:
            is_wishlisted = False
        cat = cats.get(l.sku) if l.sku else None

        title = (cat.title if cat else None) or (item.custom_title if item else None) or l.sku or "Unknown item"
        category = (cat.category if cat else None) or (item.category if item else None)
        # DV6-13 — inherit the shared catalogue reference image when the seller has no public photo.
        item_photos = photos_by_item.get(l.item_id, [])
        if not item_photos and cat and cat.thumbnail_url:
            item_photos = [cat.thumbnail_url]

        out.append({
            "id": str(l.id),
            "item_id": str(l.item_id),
            "seller_id": str(l.seller_id),
            "sku": l.sku,
            "title": title,
            "category": category,
            # item specs + real uploaded photos (DF-17)
            "brand": item.brand if item else None,
            "scale": item.scale if item else None,
            "release_year": item.release_year if item else None,
            "description": item.description if item else None,
            # Pre-order listing display (DV4-07a) — a listing whose underlying item is a
            # pre-order shows a "Pre-order" tag + launch window + ordered-from store, matching
            # design_v4 ListingView (l.acq/poDate/poSeller).
            "acq": "preorder" if (item and item.status == "preorder") else "inhand",
            "preorder_eta": item.preorder_eta if item else None,
            "preorder_seller": item.preorder_seller if item else None,
            "photos": item_photos,
            "cover_url": item_photos[0] if item_photos else None,
            # seller
            "handle": seller.handle if seller else None,
            "name": seller.name if seller else None,
            "seller_city": seller.city if seller else None,
            "avatar_url": seller.avatar_url if seller else None,
            "rating": float(seller.rating) if seller else 0,
            "vouches_count": vouches_by_seller.get(l.seller_id, 0),
            # DV8 — trust row shows Vouches · Joined (deals retired, ratings dead).
            "seller_joined": seller.created_at.year if seller and seller.created_at else None,
            # listing
            "price": l.price,
            "currency": l.currency,
            "retail_price": l.retail_price,
            "qty": l.qty,
            "condition": l.condition,
            "condition_notes": l.condition_notes,
            "trade_willing": l.trade_willing,
            "ships_from_city": l.ships_from_city,
            "ships_nationwide": l.ships_nationwide,
            "shipping_cost": l.shipping_cost,
            "notes": l.notes,
            "terms": l.terms or [],
            "status": l.status,
            "saves_count": l.saves_count,
            "likes_count": l.likes_count,
            "watching_count": l.watching_count,
            "is_saved": l.id in saved_ids,
            "is_liked": l.id in liked_ids,
            "is_wishlisted": is_wishlisted,
            "is_mine": bool(viewer and viewer.id == l.seller_id),
            "created_at": l.created_at.isoformat(),
        })
    return out
