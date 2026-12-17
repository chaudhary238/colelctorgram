"""Home "Collectors to follow" (founder 2026-12-17).

Before: the same top-followed accounts every time, so testers saw the same 3 faces
until they followed them. Now (the common "who to follow" pattern, sized for our
1 worker / no Redis / Neon setup):

1. POOL, shared by everyone, rebuilt at most once an hour, kept in process memory:
   people active in the last 30 days (posted, added an item, or commented). Staff,
   suspended and banned accounts are left out; empty profiles never qualify because
   they have no activity. Capped at the POOL_CAP most recently active.
2. SCORE, per viewer, in memory: +3 per shared interest category, +4 if someone you
   follow follows them, +3 if they posted in the last 7 days, + log2(1 + followers)
   (so big accounts help a little but can't dominate).
3. DRAW, per viewer: weighted random pick of `limit` from the top TOP_K, seeded by
   viewer id + today's date (IST). Same faces all day, a new set tomorrow. Nothing is
   stored: re-running gives the same answer.

Cost per call: the viewer's follow + block ids (already needed), one indexed
friends-of-friends query, and sub-millisecond maths over <= POOL_CAP rows. The pool
query runs at most 24 times a day per worker, whatever the user count.
"""
from __future__ import annotations

import hashlib
import math
import random
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from sqlalchemy import DateTime, cast, func, null, select, union_all
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.item import Item
from app.models.post import Comment, Post
from app.models.user import Follow, User

POOL_TTL_S = 3600
POOL_CAP = 2000
ACTIVE_DAYS = 30
RECENT_POST_DAYS = 7
TOP_K = 15
IST = timezone(timedelta(hours=5, minutes=30))


@dataclass(frozen=True)
class Candidate:
    id: uuid.UUID
    handle: str
    name: str
    avatar_url: str | None
    city: str | None
    followers_count: int
    interests: frozenset[str]
    last_post_at: datetime | None


_pool: list[Candidate] = []
_pool_at: float = 0.0


def reset_pool() -> None:
    """Drop the cached pool (tests; also safe to call after bulk data changes)."""
    global _pool, _pool_at
    _pool, _pool_at = [], 0.0


async def _build_pool(db: AsyncSession) -> list[Candidate]:
    since = datetime.now(timezone.utc) - timedelta(days=ACTIVE_DAYS)
    acts = union_all(
        select(Post.user_id.label("uid"), Post.created_at.label("at"), Post.created_at.label("post_at")).where(Post.created_at >= since),
        select(Item.user_id, Item.created_at, cast(null(), DateTime(timezone=True))).where(Item.created_at >= since),
        select(Comment.user_id, Comment.created_at, cast(null(), DateTime(timezone=True))).where(Comment.created_at >= since),
    ).subquery()
    last = (
        select(acts.c.uid, func.max(acts.c.at).label("last_at"), func.max(acts.c.post_at).label("last_post_at"))
        .group_by(acts.c.uid)
        .subquery()
    )
    rows = (await db.execute(
        select(User, last.c.last_post_at)
        .join(last, last.c.uid == User.id)
        .where(User.is_admin.is_(False), User.is_suspended.is_(False), User.banned_at.is_(None))
        .order_by(last.c.last_at.desc())
        .limit(POOL_CAP)
    )).all()
    return [
        Candidate(
            id=u.id, handle=u.handle, name=u.name, avatar_url=u.avatar_url, city=u.city,
            followers_count=u.followers_count or 0, interests=frozenset(u.interests or []),
            last_post_at=last_post_at,
        )
        for u, last_post_at in rows
    ]


async def get_pool(db: AsyncSession) -> list[Candidate]:
    global _pool, _pool_at
    if not _pool_at or time.monotonic() - _pool_at > POOL_TTL_S:
        _pool = await _build_pool(db)
        _pool_at = time.monotonic()
    return _pool


def _score(c: Candidate, my_interests: set[str], fof: set[uuid.UUID], now: datetime) -> float:
    s = 3.0 * len(my_interests & c.interests)
    if c.id in fof:
        s += 4.0
    if c.last_post_at and now - c.last_post_at <= timedelta(days=RECENT_POST_DAYS):
        s += 3.0
    s += math.log2(1 + c.followers_count)
    return s


def day_seed(user_id: uuid.UUID, now: datetime | None = None) -> int:
    day = (now or datetime.now(timezone.utc)).astimezone(IST).date().isoformat()
    return int.from_bytes(hashlib.sha256(f"{user_id}:{day}".encode()).digest()[:8], "big")


def _weighted_pick(cands: list[tuple[float, Candidate]], k: int, rng: random.Random) -> list[Candidate]:
    pool = list(cands)
    out: list[Candidate] = []
    while pool and len(out) < k:
        total = sum(w for w, _ in pool)
        r = rng.uniform(0, total)
        acc = 0.0
        for i, (w, c) in enumerate(pool):
            acc += w
            if acc >= r:
                out.append(c)
                pool.pop(i)
                break
        else:  # float edge case
            out.append(pool.pop()[1])
    return out


async def suggest(db: AsyncSession, me: User, exclude: set[uuid.UUID], following: set[uuid.UUID], limit: int, now: datetime | None = None) -> list[Candidate]:
    now = now or datetime.now(timezone.utc)
    pool = await get_pool(db)
    eligible = [c for c in pool if c.id not in exclude]
    fof: set[uuid.UUID] = set()
    if following and eligible:
        fof = set((await db.execute(
            select(Follow.following_id).where(
                Follow.follower_id.in_(following), Follow.following_type == "user",
            ).distinct()
        )).scalars().all())
    mine = set(me.interests or [])
    scored = sorted(((_score(c, mine, fof, now), c) for c in eligible), key=lambda t: (-t[0], str(t[1].id)))
    # +1 so a zero-score candidate (no overlap, no followers) can still be drawn.
    top = [(s + 1.0, c) for s, c in scored[:TOP_K]]
    return _weighted_pick(top, limit, random.Random(day_seed(me.id, now)))
