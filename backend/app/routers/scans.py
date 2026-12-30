"""AI scan and scan tokens (founder design 2026-12-24).

Scan: reserve a token and commit → ask the model with no database connection held → settle.
A photo we can't identify, or any error, gives the token back.
Tokens: some free once per account; packs are bought through Razorpay. Tokens are added only
after the gateway confirms the money was captured, whichever of the two paths (return to the
page, or webhook) gets there first.
"""
import hashlib
import hmac
import json
import logging
import uuid
from datetime import datetime, timedelta, timezone
from typing import Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.dependencies import get_current_user
from app.models.catalogue import Catalogue
from app.models.item import Item
from app.models.scan import Scan, TokenAccount, TokenEvent, TokenOrder
from app.models.user import User
from app.services import scan as scanner
from app.services import llm, tokens
from app.services.catalogue import MATCH_HIGH, best_match, near_matches, norm_title
from app.services.ratelimit import rate_limit_user

log = logging.getLogger(__name__)
router = APIRouter(tags=["scan"])

FREE_FAILS_PER_DAY = 3
STALE = timedelta(minutes=4)  # longer than the model call can take, retry included
IST = timezone(timedelta(hours=5, minutes=30))
BUSY = "Lots of people are scanning right now. Please try again later, or fill it manually."
GATEWAY = "https://api.razorpay.com/v1"
REAL = func.coalesce(Scan.model, "") != "demo"  # previews don't count towards any limit


def _previewer(user: User) -> bool:
    return user.is_admin or user.handle.lower() in settings.scan_previewers


def _preview(user: User) -> bool:
    """Example results instead of a real scan: development's demo mode, and for admins and
    listed accounts until an AI key is set, so the team can try the design before launch."""
    return settings.demo_scans or (_previewer(user) and not settings.scan_enabled)


def _busy(user: User) -> bool:
    """Every AI model is over its usage limit, and not just for a few seconds."""
    return not _preview(user) and llm.resting_for(settings.scan_models) > llm.SHORT_WAIT


def _pretend_pay(user: User) -> bool:
    return settings.demo_scans or (_previewer(user) and not settings.payments_enabled)


def _today() -> datetime:
    return datetime.now(IST).replace(hour=0, minute=0, second=0, microsecond=0)


async def _fails_left(db: AsyncSession, user_id) -> int:
    n = (await db.execute(select(func.count()).select_from(Scan).where(
        Scan.user_id == user_id, Scan.status == "unidentified", REAL, Scan.created_at >= _today()))).scalar_one()
    return max(0, FREE_FAILS_PER_DAY - n)


async def _release_stale(db: AsyncSession, user_id) -> None:
    """A scan cut off by a restart still holds its token; give it back."""
    rows = (await db.execute(select(Scan).where(
        Scan.user_id == user_id, Scan.status == "processing",
        Scan.created_at < datetime.now(timezone.utc) - STALE))).scalars().all()
    for s in rows:
        await tokens.finish(db, s, "failed", error="Interrupted")


def _balance_out(a: TokenAccount) -> dict:
    # "9/10" while on free tokens only; a plain count once any were bought or given.
    return {"balance": a.balance, "of": a.free_total if not a.purchased_total and a.balance <= a.free_total else None}


@router.get("/tokens")
async def my_tokens(db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    await _release_stale(db, user.id)
    a = await tokens.account(db, user.id)
    return {
        **_balance_out(a),
        "scan_enabled": settings.scan_enabled or _preview(user),
        "scan_busy": _busy(user),
        "buy_enabled": settings.payments_enabled or _pretend_pay(user),
        "demo": _preview(user),
        "buy_demo": _pretend_pay(user),
        "free_fails_left": await _fails_left(db, user.id),
        "packs": [{"id": k, **v} for k, v in tokens.PACKS.items()],
    }


@router.get("/tokens/history")
async def token_history(db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    rows = (await db.execute(
        select(TokenEvent).where(TokenEvent.user_id == user.id).order_by(TokenEvent.created_at.desc()).limit(30)
    )).scalars().all()
    return {"items": [{"id": str(e.id), "kind": e.kind, "delta": e.delta, "created_at": e.created_at} for e in rows]}


# ── Scans ────────────────────────────────────────────────────────────────────
class ScanBody(BaseModel):
    client_id: str = Field(min_length=8, max_length=64)
    photo_url: str = Field(max_length=600)
    # Which example to show in a preview. Ignored on a real scan.
    preview: Literal["new", "match", "unidentified", "error"] = "new"


def _public(result: dict | None) -> dict | None:
    """Without our own bookkeeping; `searched` tells the form the brand was looked up."""
    if not result or "title" not in result:
        return None
    return {k: v for k, v in result.items() if k != "steps"} | {"searched": any(x["step"] == "search" for x in result.get("steps", []))}


async def _scan_out(db: AsyncSession, s: Scan) -> dict:
    match = None
    if s.matched_sku:
        c = (await db.execute(select(Catalogue).where(Catalogue.sku == s.matched_sku, Catalogue.status != "removed"))).scalar_one_or_none()
        if c:
            owners = (await db.execute(select(func.count(func.distinct(Item.user_id))).where(
                Item.sku == c.sku, Item.status.in_(["owned", "preorder"])))).scalar_one()
            match = {"sku": c.sku, "title": c.title, "brand": c.brand, "scale": c.scale,
                     "thumbnail_url": c.thumbnail_url, "owners_count": owners}
    return {
        "id": str(s.id), "status": s.status, "charged": s.charged, "photo_url": s.photo_url, "error": s.error,
        "result": _public(s.result), "match": match,
        **_balance_out(await tokens.account(db, s.user_id)),
        "free_fails_left": await _fails_left(db, s.user_id),
    }


@router.post("/scans", dependencies=[Depends(rate_limit_user("scan"))])
async def create_scan(body: ScanBody, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    demo = _preview(user)
    if not (settings.scan_enabled or demo):
        raise HTTPException(503, "Scanning isn't switched on yet.")
    if _busy(user):
        raise HTTPException(503, BUSY)
    key = scanner.photo_key(body.photo_url, user.id)
    if not key:
        raise HTTPException(400, "Upload the photo first.")
    uid = user.id
    again = select(Scan).where(Scan.user_id == uid, Scan.client_id == body.client_id)
    if s := (await db.execute(again)).scalar_one_or_none():
        return await _scan_out(db, s)

    await _release_stale(db, uid)
    if not await _fails_left(db, uid):
        raise HTTPException(429, "You've used today's free retries. Scan again tomorrow, or fill it manually.")
    today = (await db.execute(select(func.count()).select_from(Scan).where(REAL, Scan.created_at >= _today()))).scalar_one()
    if today >= settings.scan_daily_cap:
        raise HTTPException(503, "Scanning is full for today. Please try again tomorrow, or fill it manually.")

    await tokens.account(db, uid)
    s = Scan(user_id=uid, client_id=body.client_id, photo_url=body.photo_url, status="processing")
    db.add(s)
    try:
        await db.flush()
    except IntegrityError:  # the same photo sent twice at once
        await db.rollback()
        return await _scan_out(db, (await db.execute(again)).scalar_one())
    if not await tokens.spend(db, uid, s.id):
        await db.rollback()
        raise HTTPException(402, "You've used all your tokens.")
    await db.commit()  # token held; the connection goes back to the pool while the model works

    status, values = "failed", {}
    try:
        r = await scanner.read_photo(key, lambda reading: _lookup(db, reading), body.preview if demo else None)
        values = {"model": r.model, "input_tokens": r.input_tokens, "output_tokens": r.output_tokens}
        if not r.identified:
            status = "unidentified"
        else:
            hit = r.sku or (await _demo_match(db, r) if demo else None)
            status = "match" if hit else "new"
            title = "" if r.title.startswith("demo:") else r.title
            values |= {"matched_sku": hit, "result": {"title": title, "category": r.category, "attrs": r.attrs, "description": r.description, "confidence": r.confidence}}
        if r.steps:  # what the later steps used, for the admin report
            values["result"] = (values.get("result") or {}) | {"steps": r.steps}
    except scanner.ScanError as e:
        values["error"] = str(e)
    except Exception:
        log.exception("scan %s failed", s.id)
        await db.rollback()
        await db.refresh(s)
        values["error"] = "Something went wrong. Please try again."
    await tokens.finish(db, s, status, **values)
    await db.commit()
    await db.refresh(s)
    return await _scan_out(db, s)


async def _lookup(db: AsyncSession, r: scanner.Reading) -> tuple[str | None, list[dict]]:
    """Our own entries for this title: the sure one, or those that come close."""
    q = norm_title(r.title)
    hit = await best_match(db, r.category, q, min_score=MATCH_HIGH)
    near = [] if hit else [{"sku": c.sku, "title": c.title, "brand": c.brand, "scale": c.scale} for c in await near_matches(db, r.category, q)]
    sku = hit[0].sku if hit else None
    await db.commit()  # give the connection back: another AI call may follow
    return sku, near


async def _demo_match(db: AsyncSession, r: scanner.Reading) -> str | None:
    if r.title.startswith("demo:"):
        return (await db.execute(select(Catalogue.sku).where(Catalogue.category == r.category, Catalogue.status != "removed")
                                 .order_by(Catalogue.is_verified.desc(), Catalogue.sku).limit(1))).scalar_one_or_none()
    return (await _lookup(db, r))[0]


@router.get("/scans/{scan_id}")
async def get_scan(scan_id: uuid.UUID, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    s = (await db.execute(select(Scan).where(Scan.id == scan_id, Scan.user_id == user.id))).scalar_one_or_none()
    if not s:
        raise HTTPException(404, "Scan not found")
    return await _scan_out(db, s)


# ── Buying tokens (Razorpay Standard Checkout) ───────────────────────────────
class OrderBody(BaseModel):
    pack_id: str


class PaidBody(BaseModel):
    payment_id: str = Field(min_length=1, max_length=64)
    signature: str = Field(min_length=1, max_length=256)


async def _gateway(method: str, path: str, **kw) -> dict:
    try:
        async with httpx.AsyncClient(timeout=20) as c:
            res = await c.request(method, GATEWAY + path, auth=(settings.razorpay_key_id, settings.razorpay_key_secret), **kw)
        res.raise_for_status()
        return res.json()
    except (httpx.HTTPError, ValueError) as e:
        log.warning("payment gateway %s %s failed: %s", method, path, e)
        raise HTTPException(502, "The payment service isn't responding. No money was taken by this step; please try again.") from e


def _signed(secret: str, message: bytes, signature: str) -> bool:
    return bool(secret) and hmac.compare_digest(hmac.new(secret.encode(), message, hashlib.sha256).hexdigest().encode(), signature.encode())


def _settles(order: TokenOrder, payment: dict) -> bool:
    return (payment.get("status") == "captured" and payment.get("order_id") == order.gateway_order_id
            and payment.get("amount") == order.amount and payment.get("currency") == order.currency)


async def _own_order(db: AsyncSession, order_id: uuid.UUID, user: User) -> TokenOrder:
    o = (await db.execute(select(TokenOrder).where(TokenOrder.id == order_id, TokenOrder.user_id == user.id))).scalar_one_or_none()
    if not o:
        raise HTTPException(404, "Order not found")
    return o


async def _order_out(db: AsyncSession, o: TokenOrder) -> dict:
    await db.commit()
    await db.refresh(o)
    return {"id": str(o.id), "status": o.status, "tokens": o.tokens, "amount": o.amount, **_balance_out(await tokens.account(db, o.user_id))}


@router.post("/tokens/orders", status_code=201, dependencies=[Depends(rate_limit_user("order"))])
async def create_order(body: OrderBody, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    pack = tokens.PACKS.get(body.pack_id)
    if not pack:
        raise HTTPException(400, "Unknown pack")
    demo = _pretend_pay(user)
    if not (settings.payments_enabled or demo):
        raise HTTPException(503, "Buying tokens isn't open yet.")
    o = TokenOrder(id=uuid.uuid4(), user_id=user.id, pack_id=body.pack_id, tokens=pack["tokens"], amount=pack["amount"], currency="INR", status="created")
    if not demo:
        made = await _gateway("POST", "/orders", json={"amount": o.amount, "currency": o.currency, "receipt": str(o.id)})
        o.gateway_order_id = made["id"]
    db.add(o)
    await db.commit()  # must exist before the gateway can call back
    return {"id": str(o.id), "tokens": o.tokens, "amount": o.amount, "currency": o.currency,
            "demo": demo, "gateway_order_id": o.gateway_order_id, "gateway_key": settings.razorpay_key_id or None}


@router.post("/tokens/orders/{order_id}/confirm")
async def confirm_order(order_id: uuid.UUID, body: PaidBody, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    """The browser is back from checkout. Still `created` = the money isn't captured yet."""
    o = await _own_order(db, order_id, user)
    if o.status != "paid":
        if o.gateway_order_id is None:  # made as a pretend payment
            if not _pretend_pay(user):
                raise HTTPException(400, "This payment couldn't be verified.")
            await tokens.credit_order(db, o, f"demo-{o.id}")
        else:
            if not _signed(settings.razorpay_key_secret, f"{o.gateway_order_id}|{body.payment_id}".encode(), body.signature):
                raise HTTPException(400, "This payment couldn't be verified.")
            if _settles(o, await _gateway("GET", f"/payments/{body.payment_id}")):
                await tokens.credit_order(db, o, body.payment_id)
    return await _order_out(db, o)


@router.get("/tokens/orders/{order_id}")
async def get_order(order_id: uuid.UUID, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    return await _order_out(db, await _own_order(db, order_id, user))


@router.post("/tokens/webhook")
async def gateway_webhook(request: Request, db: AsyncSession = Depends(get_db)):
    raw = await request.body()
    if not _signed(settings.razorpay_webhook_secret, raw, request.headers.get("x-razorpay-signature", "")):
        raise HTTPException(400, "Bad signature")
    try:
        event = json.loads(raw)
        payment = event["payload"]["payment"]["entity"]
    except (ValueError, KeyError, TypeError):
        return {"ok": True}  # an event we don't use
    if event.get("event") == "payment.captured" and payment.get("order_id"):
        o = (await db.execute(select(TokenOrder).where(TokenOrder.gateway_order_id == payment["order_id"]))).scalar_one_or_none()
        if o and _settles(o, payment):
            await tokens.credit_order(db, o, payment["id"])
            await db.commit()  # before the 200, or a failed save would never be retried
    return {"ok": True}
