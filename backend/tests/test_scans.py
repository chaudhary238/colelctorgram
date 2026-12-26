"""AI scan + scan tokens: charging, refunds, races, buying, and the "not my item" path."""
import asyncio
import hashlib
import hmac
import io
import json
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from PIL import Image
from sqlalchemy import func, select, update

from app.config import settings
from app.models.catalogue import Catalogue
from app.models.scan import Scan, TokenAccount, TokenEvent, TokenOrder
from app.services import scan as scanner
from app.services.catalogue import norm_title
from tests.conftest import signup_verified

GOKU = {"identified": True, "title": "S.H.Figuarts Goku Ultra Instinct", "category": "figures",
        "fields": {"brand": "s.h.figuarts (bandai)", "type": "Action figure", "franchise": "Brand New Show", "scale": "", "make": "Ferrari"}}


@pytest.fixture
def ai(monkeypatch, tmp_path):
    """Scanning on, storage in a temp folder, the model replaced by `ai.reply`."""
    monkeypatch.setattr(settings, "anthropic_api_key", "test")
    monkeypatch.setattr(settings, "scan_model", "claude-opus-5-6")
    monkeypatch.setattr(settings, "scan_backup_models", "")
    monkeypatch.setattr(settings, "scan_demo", False)
    monkeypatch.setattr(settings, "scan_free_tokens", 10)
    monkeypatch.setattr(settings, "r2_access_key_id", "")
    monkeypatch.setattr(scanner, "MEDIA_LOCAL_DIR", tmp_path)

    class AI:
        reply = GOKU
        calls = 0

        def photo(self, user) -> str:
            key = f"uploads/{user['id']}/{uuid.uuid4()}.jpg"
            p = tmp_path / key
            p.parent.mkdir(parents=True, exist_ok=True)
            buf = io.BytesIO()
            Image.new("RGB", (40, 60), "teal").save(buf, "JPEG")
            p.write_bytes(buf.getvalue())
            return f"{settings.media_local_base_url}/media-files/{key}"

    state = AI()

    async def ask(image):
        assert image[:2] == b"\xff\xd8"
        state.calls += 1
        await asyncio.sleep(0.05)
        if isinstance(state.reply, Exception):
            raise state.reply
        return scanner.interpret(state.reply, model="test", input_tokens=10, output_tokens=5)

    monkeypatch.setattr(scanner, "_ask", ask)
    return state


async def do_scan(client, ai, u, **kw):
    body = {"client_id": str(uuid.uuid4()), "photo_url": ai.photo(u), **kw}
    return await client.post("/v1/scans", json=body, headers=u["headers"])


async def balance(client, u):
    return (await client.get("/v1/tokens", headers=u["headers"])).json()


async def ledger_matches(db, u):
    total = (await db.execute(select(func.sum(TokenEvent.delta)).where(TokenEvent.user_id == uuid.UUID(u["id"])))).scalar_one()
    bal = (await db.execute(select(TokenAccount.balance).where(TokenAccount.user_id == uuid.UUID(u["id"])))).scalar_one()
    return total == bal


async def test_new_item_uses_one_token_and_fills_only_listed_values(client, db, ai):
    u = await signup_verified(client, "scan_new")
    b = await balance(client, u)
    assert (b["balance"], b["of"], b["scan_enabled"]) == (10, 10, True)
    r = (await do_scan(client, ai, u)).json()
    assert (r["status"], r["charged"], r["balance"], r["of"]) == ("new", True, 9, 10)
    a = r["result"]["attrs"]
    assert a["brand"] == "S.H.Figuarts (Bandai)"           # our spelling, not the model's
    assert (a["franchise"], a["franchise__new"]) == ("Other", "Brand New Show")
    assert "scale" not in a and "make" not in a             # unsure / another category's field
    assert await ledger_matches(db, u)
    other = await signup_verified(client, "scan_other")
    assert (await client.get(f"/v1/scans/{r['id']}", headers=other["headers"])).status_code == 404


async def test_match_then_not_my_item_creates_a_separate_entry(client, db, ai):
    u = await signup_verified(client, "scan_match")
    db.add(Catalogue(sku="FIG-1", title="Goku Ultra Instinct S.H.Figuarts", norm_title=norm_title("Goku Ultra Instinct S.H.Figuarts"),
                     brand="Bandai", category="figures", status="live", is_verified=True))
    await db.commit()
    r = (await do_scan(client, ai, u)).json()
    assert (r["status"], r["match"]["sku"], r["balance"]) == ("match", "FIG-1", 9)
    add = {"custom_title": GOKU["title"], "category": "figures", "status": "intel", "cover_url": "http://x/y.jpg", "value": 100}
    linked = (await client.post("/v1/items", json=add, headers=u["headers"])).json()
    assert linked["sku"] == "FIG-1" and linked["catalogue_matched"]
    fresh = (await client.post("/v1/items", json={**add, "confirmed_new": True}, headers=u["headers"])).json()
    assert fresh["sku"] != "FIG-1" and not fresh["catalogue_matched"]
    assert (await balance(client, u))["balance"] == 9        # no extra token


async def test_preview_choice_is_ignored_on_a_real_scan(client, ai):
    u = await signup_verified(client, "scan_real")
    assert (await do_scan(client, ai, u, preview="unidentified")).json()["status"] == "new" and ai.calls == 1


async def test_unidentified_is_free_three_times_then_stops(client, db, ai):
    u = await signup_verified(client, "scan_blur")
    ai.reply = {"identified": False, "title": "", "category": "", "fields": {}}
    for left in (2, 1, 0):
        r = (await do_scan(client, ai, u)).json()
        assert (r["status"], r["charged"], r["balance"], r["free_fails_left"]) == ("unidentified", False, 10, left)
    assert (await do_scan(client, ai, u)).status_code == 429
    assert ai.calls == 3 and await ledger_matches(db, u)


@pytest.mark.parametrize("err", [scanner.ScanError("busy"), RuntimeError("boom")])
async def test_errors_give_the_token_back(client, db, ai, err):
    u = await signup_verified(client, "scan_err")
    ai.reply = err
    r = (await do_scan(client, ai, u)).json()
    assert (r["status"], r["charged"], r["balance"], r["free_fails_left"]) == ("failed", False, 10, 3)
    assert "boom" not in r["error"] and await ledger_matches(db, u)


async def test_last_token_is_spent_once_and_a_double_tap_is_one_scan(client, db, ai):
    u = await signup_verified(client, "scan_race")
    await balance(client, u)
    await db.execute(update(TokenAccount).values(balance=1))
    await db.commit()
    codes = sorted([r.status_code for r in await asyncio.gather(*(do_scan(client, ai, u) for _ in range(4)))])
    assert codes == [200, 402, 402, 402]
    await db.execute(update(TokenAccount).values(balance=5))
    await db.commit()
    body = {"client_id": "same-photo-1", "photo_url": ai.photo(u)}
    before = ai.calls
    rs = await asyncio.gather(*(client.post("/v1/scans", json=body, headers=u["headers"]) for _ in range(3)))
    assert {r.status_code for r in rs} == {200} and len({r.json()["id"] for r in rs}) == 1
    assert ai.calls == before + 1 and (await balance(client, u))["balance"] == 4


async def test_interrupted_scan_is_refunded(client, db, ai):
    u = await signup_verified(client, "scan_cut")
    r = (await do_scan(client, ai, u)).json()
    # Put it back to how a server restart would have left it.
    await db.execute(update(Scan).values(status="processing", created_at=datetime.now(timezone.utc) - timedelta(minutes=10)))
    await db.commit()
    assert (await balance(client, u))["balance"] == 10
    assert (await balance(client, u))["balance"] == 10       # only once
    assert (await client.get(f"/v1/scans/{r['id']}", headers=u["headers"])).json()["status"] == "failed"


async def test_only_your_own_uploaded_photo_and_only_when_switched_on(client, ai, monkeypatch):
    u, v = await signup_verified(client, "scan_a"), await signup_verified(client, "scan_b")
    base = settings.media_local_base_url
    for bad in (ai.photo(v), "http://169.254.169.254/latest", f"{base}/media-files/uploads/{u['id']}/../../../etc/passwd"):
        assert (await do_scan(client, ai, u, photo_url=bad)).status_code == 400
    monkeypatch.setattr(settings, "scan_daily_cap", 0)
    assert (await do_scan(client, ai, u)).status_code == 503
    monkeypatch.setattr(settings, "anthropic_api_key", "")
    assert (await do_scan(client, ai, u)).status_code == 503
    assert (await balance(client, u))["scan_enabled"] is False
    assert ai.calls == 0


# ── buying ───────────────────────────────────────────────────────────────────
@pytest.fixture
def gateway(monkeypatch):
    from app.routers import scans
    for k in ("razorpay_key_id", "razorpay_key_secret", "razorpay_webhook_secret"):
        monkeypatch.setattr(settings, k, k)
    monkeypatch.setattr(settings, "scan_demo", False)
    monkeypatch.setattr(settings, "scan_free_tokens", 10)
    payments: dict = {}

    async def call(method, path, **kw):
        return {"id": f"order_{uuid.uuid4().hex[:8]}"} if method == "POST" else payments[path.rsplit("/", 1)[1]]

    monkeypatch.setattr(scans, "_gateway", call)
    return payments


def sign(secret, msg):
    return hmac.new(secret.encode(), msg, hashlib.sha256).hexdigest()


async def hook(client, payment, secret="razorpay_webhook_secret"):
    raw = json.dumps({"event": "payment.captured", "payload": {"payment": {"entity": payment}}}).encode()
    return await client.post("/v1/tokens/webhook", content=raw, headers={"x-razorpay-signature": sign(secret, raw)})


async def test_purchase_is_credited_once_by_page_and_webhook(client, db, gateway):
    u = await signup_verified(client, "buyer")
    o = (await client.post("/v1/tokens/orders", json={"pack_id": "p100", "amount": 1}, headers=u["headers"])).json()
    assert (o["amount"], o["tokens"]) == (29900, 100)        # the server's price, not the request's
    pay = {"id": "pay_1", "order_id": o["gateway_order_id"], "amount": 29900, "currency": "INR", "status": "authorized"}
    gateway["pay_1"] = pay
    url = f"/v1/tokens/orders/{o['id']}/confirm"
    good = {"payment_id": "pay_1", "signature": sign("razorpay_key_secret", f"{o['gateway_order_id']}|pay_1".encode())}
    assert (await client.post(url, json={**good, "signature": "nope"}, headers=u["headers"])).status_code == 400
    assert (await client.post(url, json=good, headers=u["headers"])).json()["status"] == "created"  # not captured yet
    pay["status"] = "captured"
    rs = await asyncio.gather(hook(client, pay), client.post(url, json=good, headers=u["headers"]), hook(client, pay))
    assert {r.status_code for r in rs} == {200}
    b = await balance(client, u)
    assert (b["balance"], b["of"]) == (110, None)
    assert await ledger_matches(db, u)
    v = await signup_verified(client, "thief")
    assert (await client.post(url, json=good, headers=v["headers"])).status_code == 404


async def test_webhook_rejects_bad_signature_and_wrong_amount(client, db, gateway):
    u = await signup_verified(client, "buyer2")
    o = (await client.post("/v1/tokens/orders", json={"pack_id": "p25"}, headers=u["headers"])).json()
    pay = {"id": "pay_2", "order_id": o["gateway_order_id"], "amount": 9900, "currency": "INR", "status": "captured"}
    assert (await hook(client, pay, secret="wrong")).status_code == 400
    assert (await hook(client, {**pay, "amount": 100})).status_code == 200
    assert (await balance(client, u))["balance"] == 10
    assert (await db.execute(select(TokenOrder.status))).scalar_one() == "created"


async def test_payments_and_demo_are_off_by_default(client, monkeypatch):
    u = await signup_verified(client, "nopay")
    for k in ("razorpay_key_id", "razorpay_key_secret", "razorpay_webhook_secret"):
        monkeypatch.setattr(settings, k, "")
    monkeypatch.setattr(settings, "scan_demo", False)
    assert (await client.post("/v1/tokens/orders", json={"pack_id": "p25"}, headers=u["headers"])).status_code == 503
    assert (await client.post("/v1/tokens/webhook", content=b"{}", headers={"x-razorpay-signature": sign("", b"{}")})).status_code == 400
    monkeypatch.setattr(settings, "scan_demo", True)
    monkeypatch.setattr(settings, "app_env", "production")
    assert not settings.demo_scans and not settings.payments_enabled


def test_request_schema_covers_every_field_and_stays_strict():
    s = scanner._schema()["properties"]["fields"]
    assert set(s["required"]) == set(s["properties"]) == set(scanner.FIELD_IDS)
    assert "S.H.Figuarts (Bandai)" in scanner._system()


async def test_raising_the_free_amount_tops_up_once(client, db, ai, monkeypatch):
    u = await signup_verified(client, "topup")
    await do_scan(client, ai, u)
    monkeypatch.setattr(settings, "scan_free_tokens", 100)
    for b in await asyncio.gather(*(balance(client, u) for _ in range(4))):
        assert (b["balance"], b["of"]) == (99, 100)
    monkeypatch.setattr(settings, "scan_free_tokens", 10)   # lowering it takes nothing away
    assert (await balance(client, u))["balance"] == 99
    assert await ledger_matches(db, u)


async def test_admins_get_a_preview_until_keys_are_set(client, db, ai, monkeypatch):
    from app.models.user import User
    boss, user = await signup_verified(client, "boss_pv"), await signup_verified(client, "plain_pv")
    await db.execute(update(User).where(User.handle == "boss_pv").values(is_admin=True))
    await db.commit()
    monkeypatch.setattr(settings, "anthropic_api_key", "")
    monkeypatch.setattr(settings, "scan_backup_models", "")
    monkeypatch.setattr(settings, "scan_demo_delay", 0)
    for k in ("razorpay_key_id", "razorpay_key_secret", "razorpay_webhook_secret"):
        monkeypatch.setattr(settings, k, "")
    b, p = await balance(client, boss), await balance(client, user)
    assert b["scan_enabled"] and b["demo"] and b["buy_enabled"] and b["buy_demo"]
    assert not (p["scan_enabled"] or p["demo"] or p["buy_enabled"] or p["buy_demo"])
    for want in ("new", "new", "error", *["unidentified"] * 4):  # chosen, not a surprise; no daily stop
        r = (await do_scan(client, ai, boss, preview=want)).json()
        assert r["status"] == ("failed" if want == "error" else want) and r["free_fails_left"] == 3
    assert (await do_scan(client, ai, user)).status_code == 503
    o = (await client.post("/v1/tokens/orders", json={"pack_id": "p25"}, headers=boss["headers"])).json()
    paid = {"payment_id": "demo", "signature": "demo"}
    url = f"/v1/tokens/orders/{o['id']}/confirm"
    assert (await client.post("/v1/tokens/orders", json={"pack_id": "p25"}, headers=user["headers"])).status_code == 503
    assert (await client.post(url, json=paid, headers=boss["headers"])).json()["balance"] == 33
    # Once the keys exist everyone is on the real thing, and a pretend order is worth nothing.
    o2 = (await client.post("/v1/tokens/orders", json={"pack_id": "p25"}, headers=boss["headers"])).json()
    for k in ("anthropic_api_key", "razorpay_key_id", "razorpay_key_secret", "razorpay_webhook_secret"):
        monkeypatch.setattr(settings, k, "k")
    b = await balance(client, boss)
    assert not b["demo"] and not b["buy_demo"] and b["scan_enabled"]
    assert (await client.post(f"/v1/tokens/orders/{o2['id']}/confirm", json=paid, headers=boss["headers"])).status_code == 400
    assert ai.calls == 0


async def test_listed_accounts_get_the_preview_and_nothing_else(client, ai, monkeypatch):
    listed, other = await signup_verified(client, "pv_listed"), await signup_verified(client, "pv_other")
    monkeypatch.setattr(settings, "anthropic_api_key", "")
    monkeypatch.setattr(settings, "scan_demo_delay", 0)
    monkeypatch.setattr(settings, "scan_preview_users", " @PV_Listed , someone")
    b, o = await balance(client, listed), await balance(client, other)
    assert b["scan_enabled"] and b["demo"] and not o["scan_enabled"]
    assert (await do_scan(client, ai, listed, preview="match")).status_code == 200
    assert (await client.get("/v1/admin/console/team", headers=listed["headers"])).status_code == 403
    monkeypatch.setattr(settings, "anthropic_api_key", "k")   # real scanning replaces it
    assert not (await balance(client, listed))["demo"]
