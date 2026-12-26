"""Admin console → AI scans: is it on, what it costs, how good the answers are."""
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.models.scan import Scan, TokenAccount, TokenOrder
from app.models.user import User
from app.routers.scans import REAL, _today
from app.services import llm
from app.services.moderation import require_perm

PER_USER = 100


def _cost_by(rows) -> dict:
    """(key, model, scans, tokens in, tokens out) rows → {key: {"scans": n, "cost_inr": ₹}}.
    A model without a price on file adds its scans but no cost."""
    out: dict = defaultdict(lambda: {"scans": 0, "cost_inr": 0.0})
    for key, model, n, tin, tout in rows:
        out[key]["scans"] += n
        out[key]["cost_inr"] += (llm.cost_inr(model, tin or 0, tout or 0) or 0) if model else 0
    return out


router = APIRouter(prefix="/admin/console", tags=["admin-console"])


@router.get("/scans")
async def scan_report(days: int = Query(30, ge=1, le=365), db: AsyncSession = Depends(get_db), _=Depends(require_perm("users"))):
    since = datetime.now(timezone.utc) - timedelta(days=days)
    window = (REAL, Scan.created_at >= since)

    status = dict((await db.execute(select(Scan.status, func.count()).where(*window).group_by(Scan.status))).all())
    seconds = (await db.execute(select(func.avg(func.extract("epoch", Scan.finished_at - Scan.created_at)))
                                .where(*window, Scan.status.in_(["new", "match", "unidentified"])))).scalar()

    models = []
    for name, n, tin, tout in (await db.execute(
            select(Scan.model, func.count(), func.sum(Scan.input_tokens), func.sum(Scan.output_tokens))
            .where(*window, Scan.model.is_not(None)).group_by(Scan.model).order_by(func.count().desc()))).all():
        models.append({"model": name, "scans": n, "cost_inr": llm.cost_inr(name, tin or 0, tout or 0)})

    # Cost per person and per day (India time).
    sums = (func.count(), func.sum(Scan.input_tokens), func.sum(Scan.output_tokens))
    by_user = _cost_by((await db.execute(select(Scan.user_id, Scan.model, *sums).where(*window).group_by(Scan.user_id, Scan.model))).all())
    day = func.date(func.timezone("Asia/Kolkata", Scan.created_at))
    by_day = _cost_by((await db.execute(select(day, Scan.model, *sums).where(*window).group_by(day, Scan.model))).all())
    top = sorted(by_user, key=lambda u: (-by_user[u]["cost_inr"], -by_user[u]["scans"]))[:PER_USER]
    who = {u: (h, b) for u, h, b in (await db.execute(
        select(User.id, User.handle, TokenAccount.balance).outerjoin(TokenAccount, TokenAccount.user_id == User.id).where(User.id.in_(top)))).all()}
    paid = dict((await db.execute(select(TokenOrder.user_id, func.sum(TokenOrder.amount)).where(
        TokenOrder.user_id.in_(top), TokenOrder.status == "paid", TokenOrder.gateway_order_id.is_not(None), TokenOrder.paid_at >= since)
        .group_by(TokenOrder.user_id))).all())

    # How often people changed what the AI wrote, out of the scans that became an entry.
    fixed: Counter = Counter()
    clean = added = 0
    for c in (await db.execute(select(Scan.corrections).where(*window, Scan.corrections.is_not(None)))).scalars():
        added += 1
        clean += not c["changed"]
        fixed.update(c["changed"])

    sold = (await db.execute(select(func.count(), func.coalesce(func.sum(TokenOrder.amount), 0)).where(
        TokenOrder.status == "paid", TokenOrder.gateway_order_id.is_not(None), TokenOrder.paid_at >= since))).one()
    today = (await db.execute(select(func.count()).select_from(Scan).where(REAL, Scan.created_at >= _today()))).scalar_one()
    recent = (await db.execute(select(Scan, User.handle).join(User, User.id == Scan.user_id).where(REAL)
                               .order_by(Scan.created_at.desc()).limit(50))).all()
    return {
        "on": settings.scan_enabled,
        "demo": settings.demo_scans,
        "models_set": [{"model": m, "ready": bool(llm.usable([m])),
                        "resting_min": -(-int(llm.resting_for([m])) // 60)} for m in settings.scan_models],
        "payments_on": settings.payments_enabled,
        "today": today, "daily_cap": settings.scan_daily_cap,
        "status": status, "avg_seconds": round(float(seconds), 1) if seconds is not None else None,
        "models": models,
        "users": [{"user": who[u][0], "scans": by_user[u]["scans"], "cost_inr": round(by_user[u]["cost_inr"], 2),
                   "tokens_left": who[u][1], "paid_inr": round((paid.get(u) or 0) / 100, 2)} for u in top],
        "users_total": len(by_user),
        "days": [{"day": str(d), "scans": by_day[d]["scans"], "cost_inr": round(by_day[d]["cost_inr"], 2)} for d in sorted(by_day, reverse=True)],
        "added": added, "added_unchanged": clean, "changed_fields": fixed.most_common(12),
        "orders": sold[0], "revenue_inr": round(sold[1] / 100, 2),
        "recent": [{
            "id": str(s.id), "user": handle, "at": s.created_at.isoformat(), "status": s.status, "photo_url": s.photo_url,
            "title": (s.result or {}).get("title") or None, "category": (s.result or {}).get("category"),
            "sku": s.added_sku or s.matched_sku, "error": s.error, "model": s.model,
            "cost_inr": llm.cost_inr(s.model, s.input_tokens or 0, s.output_tokens or 0) if s.model else None,
            "changed": (s.corrections or {}).get("changed", []) if s.corrections else None,
        } for s, handle in recent],
    }
