"""Engagement & Rewards endpoints (BRD v1.4 §8.12, §9.17–9.19).

Rewards screen, daily check-in, dual-mode leaderboard, profile rank card, and the
public trophy case. Mechanics live in app.services.gamification.
"""
from typing import Optional, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies import get_current_user
from app.models.user import User
from app.services import gamification as gm

router = APIRouter(tags=["rewards"])


def _user_public(u: User) -> dict:
    return {"handle": u.handle, "name": u.name, "avatar_url": u.avatar_url}


# ── Rewards screen (§9.17) ───────────────────────────────────────────────────
@router.get("/rewards/me")
async def get_my_rewards(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return await gm.rewards_summary(db, current_user)


@router.post("/rewards/checkin")
async def daily_checkin(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Claim today's +5 (GM-04). Idempotent — a second claim returns granted:false."""
    return await gm.claim_checkin(db, current_user)


# ── Leaderboard (§9.18) — Weekly + Lifetime only (v3 §9) ─────────────────────
@router.get("/rewards/leaderboard")
async def get_leaderboard(
    period: Literal["week", "all"] = Query("week"),
    db: AsyncSession = Depends(get_db),
    me: User = Depends(get_current_user),
):
    return await gm.leaderboard(db, period=period, me=me)


# ── Profile rank card (GM-15) ────────────────────────────────────────────────
@router.get("/users/{handle}/rank")
async def get_user_rank(
    handle: str,
    db: AsyncSession = Depends(get_db),
    viewer: User = Depends(get_current_user),
):
    res = await db.execute(select(User).where(User.handle == handle.lower()))
    user = res.scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=404, detail="User not found")
    card = await gm.rank_card(db, user)
    card["user"] = _user_public(user)
    card["is_me"] = viewer is not None and viewer.id == user.id
    return card


# ── Trophy case (§9.19 / GM-13) — always public ──────────────────────────────
@router.get("/users/{handle}/badges")
async def get_user_badges(
    handle: str,
    db: AsyncSession = Depends(get_db),
    viewer: User = Depends(get_current_user),
):
    res = await db.execute(select(User).where(User.handle == handle.lower()))
    user = res.scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=404, detail="User not found")
    case = await gm.trophy_case(db, user)
    case["user"] = _user_public(user)
    case["is_me"] = viewer is not None and viewer.id == user.id
    # v9 "You earned a badge" popup (owner only): the newest season badge awarded after
    # the user last saw their badges. Never-seen users only get one from the last 7 days.
    case["new_badge"] = None
    if case["is_me"] and case["badges"]:
        from datetime import datetime, timedelta, timezone
        cutoff = user.badges_seen_at or (datetime.now(timezone.utc) - timedelta(days=7))
        fresh = [b for b in case["badges"] if b.get("awarded_at") and datetime.fromisoformat(b["awarded_at"]) > cutoff]
        if fresh:
            case["new_badge"] = max(fresh, key=lambda b: b["awarded_at"])
    return case


@router.post("/users/me/badges/seen", status_code=204)
async def mark_badges_seen(db: AsyncSession = Depends(get_db), viewer: User = Depends(get_current_user)):
    """Dismiss the 'You earned a badge' popup/banner until the next badge lands."""
    from datetime import datetime, timezone
    if not viewer:
        raise HTTPException(status_code=401, detail="Sign in")
    viewer.badges_seen_at = datetime.now(timezone.utc)
