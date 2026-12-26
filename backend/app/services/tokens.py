"""Scan-token ledger. Callers commit: `get_db` only commits after the response is sent."""
import uuid

from sqlalchemy import select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models.scan import Scan, TokenAccount, TokenEvent, TokenOrder, _now

# Prices are the server's, never the client's. Amounts in paise.
# What each AI feature costs the user, in our tokens (not the model's). One scan = one item,
# however many photos the entry ends up with. A new AI feature gets its own line here.
COST = {"scan": 1}

PACKS = {
    "p25": {"tokens": 25, "amount": 9900},
    "p100": {"tokens": 100, "amount": 29900},
}


async def _event(db: AsyncSession, user_id: uuid.UUID, delta: int, kind: str, ref: str) -> bool:
    """Record one ledger row. False when this event was already recorded."""
    row = (await db.execute(
        insert(TokenEvent).values(id=uuid.uuid4(), user_id=user_id, delta=delta, kind=kind, ref_id=ref, created_at=_now())
        .on_conflict_do_nothing(constraint="uq_token_events_kind_ref").returning(TokenEvent.id)
    )).first()
    return row is not None


async def _add(db: AsyncSession, user_id: uuid.UUID, **changes) -> None:
    await db.execute(update(TokenAccount).where(TokenAccount.user_id == user_id).values(**changes)
                     .execution_options(synchronize_session=False))


async def account(db: AsyncSession, user_id: uuid.UUID) -> TokenAccount:
    """The user's account, opened with the free tokens on first use."""
    free = settings.scan_free_tokens
    opened = (await db.execute(
        insert(TokenAccount).values(user_id=user_id, balance=free, free_total=free, purchased_total=0, created_at=_now())
        .on_conflict_do_nothing(index_elements=["user_id"]).returning(TokenAccount.user_id)
    )).first()
    if opened and free:
        await _event(db, user_id, free, "free", str(user_id))
    elif not opened:
        # The free amount was raised since this account opened: add the difference, once.
        had = select(TokenAccount.free_total).where(TokenAccount.user_id == user_id, TokenAccount.free_total < free).with_for_update()
        was = (await db.execute(had)).scalar_one_or_none()
        if was is not None and await _event(db, user_id, free - was, "free", f"{user_id}:{free}"):
            await _add(db, user_id, balance=TokenAccount.balance + (free - was), free_total=free)
    return (await db.execute(
        select(TokenAccount).where(TokenAccount.user_id == user_id).execution_options(populate_existing=True)
    )).scalar_one()


async def spend(db: AsyncSession, user_id: uuid.UUID, scan_id: uuid.UUID) -> bool:
    """Pay for a scan. One statement, so two scans can't share the last token."""
    cost = COST["scan"]
    took = (await db.execute(
        update(TokenAccount).where(TokenAccount.user_id == user_id, TokenAccount.balance >= cost)
        .values(balance=TokenAccount.balance - cost).returning(TokenAccount.balance)
        .execution_options(synchronize_session=False)
    )).first()
    if not took:
        return False
    await _event(db, user_id, -cost, "scan", str(scan_id))
    return True


async def finish(db: AsyncSession, scan: Scan, status: str, **values) -> bool:
    """Close a scan that is still processing; anything but new/match gives the token back.
    False when something else (the stale sweep) already closed it."""
    charged = status in ("new", "match")
    closed = (await db.execute(
        update(Scan).where(Scan.id == scan.id, Scan.status == "processing")
        .values(status=status, charged=charged, finished_at=_now(), **values).returning(Scan.id)
        .execution_options(synchronize_session=False)
    )).first()
    if closed and not charged:
        # Return what was taken, even if the price has changed since.
        paid = -(await db.execute(select(TokenEvent.delta).where(TokenEvent.kind == "scan", TokenEvent.ref_id == str(scan.id)))).scalar_one()
        if await _event(db, scan.user_id, paid, "refund", str(scan.id)):
            await _add(db, scan.user_id, balance=TokenAccount.balance + paid)
    return closed is not None


async def grant(db: AsyncSession, user_id: uuid.UUID, amount: int) -> int:
    """Tokens given by an admin. Returns the new balance."""
    await account(db, user_id)
    await _event(db, user_id, amount, "admin", str(uuid.uuid4()))
    await _add(db, user_id, balance=TokenAccount.balance + amount)
    return (await account(db, user_id)).balance


async def credit_order(db: AsyncSession, order: TokenOrder, payment_id: str) -> bool:
    """Add a paid order's tokens, once, however many times the gateway tells us."""
    if order.user_id is None:
        return False
    await account(db, order.user_id)
    paid = (await db.execute(
        update(TokenOrder).where(TokenOrder.id == order.id, TokenOrder.status != "paid")
        .values(status="paid", gateway_payment_id=payment_id, paid_at=_now()).returning(TokenOrder.id)
        .execution_options(synchronize_session=False)
    )).first()
    if not paid or not await _event(db, order.user_id, order.tokens, "purchase", str(order.id)):
        return False
    await _add(db, order.user_id, balance=TokenAccount.balance + order.tokens,
               purchased_total=TokenAccount.purchased_total + order.tokens)
    return True
