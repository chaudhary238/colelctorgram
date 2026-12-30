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
    monkeypatch.setattr(settings, "scan_search", False)  # never a real, paid search from a test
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

    async def no_pick(*_):
        return None, None
    monkeypatch.setattr(scanner, "_pick", no_pick)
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


# ── Admin report, grants, corrections ────────────────────────────────────────
async def test_corrections_are_recorded_and_reported(client, db, ai):
    from tests.test_integration_admin_console import make_admin

    u, other, boss = [await signup_verified(client, h) for h in ("scanner9", "scanner8", "boss9")]
    await make_admin(db, "boss9")
    s = (await do_scan(client, ai, u)).json()
    form = {"custom_title": "S.H.Figuarts Goku Ultra Instinct", "category": "figures", "status": "intel", "cover_url": s["photo_url"],
            "confirmed_new": True, "value": 100, "scan_id": s["id"],
            "fields": {"brand": "S.H.Figuarts (Bandai)", "type": "Statue", "franchise": "Other", "scale": "1/12", "_new": {"franchise": "brand new  show"}}}
    # Someone else's scan id is ignored, not an error.
    assert (await client.post("/v1/items", json=form, headers=other["headers"])).status_code == 201
    r = await client.post("/v1/items", json=form, headers=u["headers"])
    assert r.status_code == 201, r.text
    row = (await db.execute(select(Scan).where(Scan.id == uuid.UUID(s["id"])).execution_options(populate_existing=True))).scalar_one()
    assert row.corrections == {"changed": ["type"], "filled": ["scale"]}
    assert row.added_sku == r.json()["sku"]

    assert (await client.get("/v1/admin/console/scans", headers=u["headers"])).status_code == 403
    rep = (await client.get("/v1/admin/console/scans", headers=boss["headers"])).json()
    assert rep["status"] == {"new": 1} and rep["added"] == 1 and rep["added_unchanged"] == 0
    assert rep["changed_fields"] == [["type", 1]] and rep["models"] == [{"model": "test", "scans": 1, "cost_inr": None}]
    assert rep["users"] == [{"user": "scanner9", "scans": 1, "cost_inr": 0, "tokens_left": 9, "paid_inr": 0}]
    await db.execute(update(Scan).values(model="gemini-3.1-flash-lite", input_tokens=1_000_000, output_tokens=0))
    await db.commit()
    paid = (await client.get("/v1/admin/console/scans", headers=boss["headers"])).json()
    assert paid["users"][0]["cost_inr"] == paid["days"][0]["cost_inr"] == paid["recent"][0]["cost_inr"] == 22.5 and paid["days"][0]["scans"] == 1
    assert rep["brand_scores"][0] == {"band": "90-100", "given": 0, "changed": 0} and rep["recent"][0]["user"] == "scanner9" and rep["recent"][0]["changed"] == ["type"]


async def test_admin_gives_tokens(client, db, ai):
    from tests.test_integration_admin_console import make_admin

    u, boss = [await signup_verified(client, h) for h in ("lucky1", "boss8")]
    await make_admin(db, "boss8")
    url = f"/v1/admin/console/users/{u['id']}/action"
    assert (await client.post(url, json={"action": "tokens", "amount": 5}, headers=u["headers"])).status_code == 403
    assert (await client.post(url, json={"action": "tokens", "amount": 0}, headers=boss["headers"])).status_code == 422
    r = await client.post(url, json={"action": "tokens", "amount": 5, "message": "Enjoy"}, headers=boss["headers"])
    assert r.json()["result"] == "15 tokens now"
    b = await balance(client, u)
    assert (b["balance"], b["of"]) == (15, None)
    assert await ledger_matches(db, u)
    assert (await client.get("/v1/admin/console/users/lucky1", headers=boss["headers"])).json()["ai_tokens"] == 15


def test_corrections_and_cost():
    from app.services import llm

    got = {"title": "A B", "category": "figures", "attrs": {"brand": "Mafex"}}
    assert scanner.corrections(got, " a  b", "figures", {"brand": "Mafex"}) == {"changed": [], "filled": []}
    assert scanner.corrections(got, "C", "diecast", {"make": "BMW"}) == {"changed": ["title", "category"], "filled": []}
    assert llm.cost_inr("claude-haiku-5-5", 1_000_000, 1_000_000) == 54.0
    assert llm.cost_inr("someone-elses-model", 1, 1) is None


async def test_accuracy_script_judges(tmp_path, monkeypatch):
    from app.services import llm
    # The script stays on the machine that has it: backend/scripts is not in git.
    acc = pytest.importorskip("scripts.scan_accuracy")

    Image.new("RGB", (30, 30)).save(tmp_path / "a.jpg")
    (tmp_path / "bad.jpg").write_bytes(b"not a photo")
    (tmp_path / "answers.csv").write_text("file,title,category,brand,type,scale\na.jpg,Goku Ultra Instinct,figures,S.H.Figuarts (Bandai),Statue,1/12\nbad.jpg,,none,,,\n")
    monkeypatch.setattr(settings, "anthropic_api_key", "k")

    async def ask(models, **kw):
        return llm.Answer(GOKU, models[0], 7500, 1000)
    monkeypatch.setattr(llm, "ask", ask)
    monkeypatch.setattr("sys.argv", ["x", str(tmp_path), "--models", "claude-haiku-5-5", "--yes"])
    await acc.main()
    out = (tmp_path / "results-claude-haiku-5-5.csv").read_text(encoding="utf-8-sig").splitlines()
    assert out[1].startswith("a.jpg,right,") and ",type,scale," in out[1]
    assert out[2].startswith("bad.jpg,error,")


async def test_over_the_ai_limit_nothing_is_charged_and_the_card_steps_back(client, db, ai, monkeypatch):
    from app.services import llm

    u = await signup_verified(client, "patient1")
    assert (await balance(client, u))["scan_busy"] is False
    monkeypatch.setitem(llm._resting, "claude-opus-5-6", llm.time.time() + 3600)
    r = await do_scan(client, ai, u)
    assert r.status_code == 503 and "scanning right now" in r.json()["detail"]
    b = await balance(client, u)
    assert (b["scan_busy"], b["balance"], ai.calls) == (True, 10, 0)
    monkeypatch.setitem(llm._resting, "claude-opus-5-6", llm.time.time() + 5)  # nearly over: just wait
    assert (await do_scan(client, ai, u)).status_code == 200


def test_a_brand_nobody_can_read_is_left_empty():
    raw = {"printed_text": "MARVEL AVENGERS", "identified": True, "title": "S.H.Figuarts Captain America (Infinity War)", "category": "figures",
           "fields": {"brand": "S.H.Figuarts (Bandai)", "scale": "1/12", "franchise": "Marvel"}}
    r = scanner.interpret({**raw, "maker_text": ""})
    assert (r.title, r.attrs) == ("Captain America (Infinity War)", {"franchise": "Marvel"})
    assert "brand" not in scanner.interpret({**raw, "maker_text": "MARVEL"}).attrs  # the film, not the maker
    assert "brand" not in scanner.interpret({**raw, "maker_text": "S.H.Figuarts", "printed_text": "MARVEL"}).attrs  # claimed, not transcribed
    assert scanner._names("POPMART", "Pop Mart") and scanner._names("Hasbro", "Marvel Legends (Hasbro)")
    r = scanner.interpret({**raw, "maker_text": "S.H. FIGUARTS, BANDAI", "printed_text": "BANDAI S.H. FIGUARTS MARVEL"})
    assert r.title == raw["title"] and r.attrs["scale"] == "1/12"


def test_a_title_never_calls_an_item_fake():
    for t in ("Thor MAFEX No. 104 (Counterfeit/Bootleg)", "Bootleg Thor MAFEX No. 104", "Thor MAFEX No. 104 - fake"):
        assert scanner.interpret({"identified": True, "title": t, "category": "figures"}).title == "Thor MAFEX No. 104"


def test_listed_names_first_then_other_and_a_safe_description():
    def read(**kw):
        return scanner.interpret({"identified": True, "title": "Optimus Prime", "category": "figures", "maker_text": "MAFEX", "fields": {},
                                  "printed_text": kw.get("maker_text", "MAFEX"), **kw})
    assert read(fields={"brand": "MAFEX"}).attrs == {"brand": "Mafex (Medicom)"}
    assert read(fields={"brand": "Yolopark", "type": "Robot", "franchise": "transformers"}, maker_text="yolopark").attrs == {
        "brand": "Other", "brand__new": "Yolopark", "franchise": "Transformers"}  # "Robot" isn't one of our types
    assert read(fields={"scale": "1/15"}, maker_text="").attrs == {}  # no maker, not printed: a guess
    assert read(fields={"brand": "Mafex", "scale": "1/15"}).attrs == {"brand": "Mafex (Medicom)", "scale": "Other", "scale__new": "1/15"}
    assert read(description=" A red  robot. ").description == "A red robot."
    assert read(description="A red robot. A bootleg. Has 2 heads.").description == "A red robot. Has 2 heads."
    assert read(description="1/12 iconic robot by Mafex.").description == "1/12 robot by Mafex."
    assert read(description="6-inch figure of X. Stands about 9 cm tall. No. 285 in the line.").description == "Figure of X. No. 285 in the line."
    assert read(description="6-inch figure.", printed_text="MAFEX 2026").description == "Figure."
    assert scanner._plain("In an iconic yellow suit, a premium armoured hat") == "In a yellow suit, an armoured hat"
    assert read(description="A 20cm kit.", printed_text="MAFEX 20CM").description == "A 20cm kit."
    r = read(title="Optimus Prime (Diamond Select Toys)", maker_text="", description="A robot. Released by Diamond Select Toys.")
    assert (r.title, r.description) == ("Optimus Prime", "A robot.")  # named in the text only
    r = read(fields={"brand": "Hot Toys"}, maker_text="", title_confidence=90, brand_confidence=95)
    assert r.confidence == {"title": 90, "brand": 0} and scanner.needs_search(r)
    assert scanner.missing(r) == ["brand", "type", "franchise", "scale"]
    assert "grade" not in scanner.missing(scanner.Reading(True, "X", "kits", {"kitType": "Resin kit"}))
    assert read(fields={"brand": "Hot Toys"}, maker_text="", description="A Hot Toys robot.").description == ""
    r = read(title="Ferrari F40 1/64 Scale Taisan", fields={"scale": "1/64"}, maker_text="", description="A detailed 1/64 scale diecast car.")
    assert (r.title, r.description, r.attrs) == ("Ferrari F40 Taisan", "A detailed diecast car.", {})


def test_a_printed_scale_stays_without_a_maker_and_a_read_maker_fills_the_brand():
    car = {"identified": True, "title": "Koenigsegg One:1", "category": "diecast", "fields": {"scale": "1/64", "make": "Koenigsegg"}}
    r = scanner.interpret({**car, "maker_text": "", "printed_text": "ONE:1 KOENIGSEGG MODEL SCALE:1/64"})
    assert (r.title, r.attrs) == ("Koenigsegg One:1", {"scale": "1/64", "make": "Koenigsegg"})
    assert "scale" not in scanner.interpret({**car, "maker_text": "", "printed_text": "ONE:1 KOENIGSEGG"}).attrs
    r = scanner.interpret({**car, "maker_text": "MINI GT", "printed_text": "MINI GT 1:64"})
    assert r.attrs["brand"] == "Mini GT"
    r = scanner.interpret({**car, "maker_text": "車魔王", "printed_text": "車魔王 DEMON KING", "fields": {"brand": "Demon King"}})
    assert (r.attrs["brand"], r.attrs["brand__new"]) == ("Other", "Demon King")
    assert scanner._without("Captain America (Infinity War MAFEX)", "Mafex") == "Captain America (Infinity War)"
    assert scanner._without("MAFEX No. 285 Wolverine (Mafex)", "Mafex") == "No. 285 Wolverine"


# ── Later steps: our own database, then Google Search for what is still missing ─────────
FOUND = {"printed_text": "INVINCIBLE", "identified": True, "title": "Invincible Wave 1 Invincible", "maker": "Jada Toys", "maker_basis": "found on web",
         "category": "figures", "fields": {"scale": "1/12", "franchise": "Invincible", "type": ""}, "description": "Invincible in blue.",
         "title_confidence": 85, "brand_confidence": 80}
NO_BRAND = {"printed_text": "INVINCIBLE", "maker_text": "", "identified": True, "title": "Invincible Figure", "category": "figures",
            "fields": {"type": "Action figure", "franchise": "Invincible"}, "description": "A figure.", "title_confidence": 70, "brand_confidence": 0}
FULL = NO_BRAND | {"printed_text": "MAFEX 1/12", "maker_text": "MAFEX", "title_confidence": 95, "brand_confidence": 95,
                   "fields": {"brand": "MAFEX", "scale": "1/12", "type": "Action figure", "franchise": "Invincible"}}
OURS = [{"sku": "A", "title": "Hot Toys Invincible", "brand": "Hot Toys", "scale": "1/6"}, {"sku": "B", "title": "Jada Invincible", "brand": "Jada Toys", "scale": None}]


@pytest.fixture
def flow(monkeypatch):
    """The real flow with every model call faked. `calls` = the steps taken, in order."""
    from app.services import llm

    class S:
        first, second, entry = NO_BRAND, FOUND, {"entry": 0, "sure": 0}
        strong, near = None, []

        async def lookup(self, r):
            self.calls.append("lookup")
            return self.strong, self.near

        async def run(self):
            self.calls = []
            return await scanner.look(b"x", self.lookup)
    s = S()
    monkeypatch.setattr(settings, "gemini_api_key", "k")
    monkeypatch.setattr(settings, "scan_model", "gemini-3.1-flash-lite")
    monkeypatch.setattr(settings, "scan_backup_models", "")
    monkeypatch.setattr(settings, "scan_search", True)

    async def ask(models, *, schema, search=False, **kw):
        step, d = ("search", s.second) if search else ("pick", s.entry) if "entry" in schema["properties"] else ("scan", s.first)
        s.calls.append(step)
        if d is None:
            raise llm.LLMError("down")
        return llm.Answer(d, models[0], 1000, 100)
    monkeypatch.setattr(llm, "ask", ask)
    return s


async def test_missing_fields_are_looked_up_and_filled(flow, monkeypatch):
    r = await flow.run()
    assert flow.calls == ["scan", "lookup", "search", "lookup"]
    assert r.title == "Invincible Wave 1 Invincible" and r.model == "gemini-3.1-flash-lite" and r.steps[0]["model"] == "gemini-helium"
    assert r.attrs == {"type": "Action figure", "franchise": "Invincible", "brand": "Jada Toys", "scale": "1/12"} and not scanner.missing(r)
    flow.first = FULL
    r = await flow.run()
    assert flow.calls == ["scan", "lookup"] and r.steps == []                       # complete and sure: nothing more to pay for
    flow.first = FULL | {"fields": FULL["fields"] | {"scale": ""}}
    r = await flow.run()
    assert "search" in flow.calls and r.attrs["scale"] == "1/12"                    # one empty field is enough
    flow.first = FULL | {"title_confidence": 60}
    await flow.run()
    assert "search" in flow.calls                                                   # so is an unsure title
    monkeypatch.setattr(settings, "scan_search", False)
    await flow.run()
    assert flow.calls == ["scan", "lookup"]


async def test_our_own_entry_ends_the_scan(flow):
    flow.strong = "SKU1"
    assert (await flow.run()).sku == "SKU1" and flow.calls == ["scan", "lookup"]
    flow.strong, flow.near, flow.entry = None, OURS, {"entry": 2, "sure": 90}
    r = await flow.run()
    assert (r.sku, flow.calls, r.steps[0]["step"]) == ("B", ["scan", "lookup", "pick"], "database")
    for entry in ({"entry": 2, "sure": 50}, {"entry": 0, "sure": 99}, {"entry": 7, "sure": 99}, None):
        flow.entry = entry
        r = await flow.run()
        assert r.sku is None and "search" in flow.calls
    flow.first, flow.entry = FULL, {"entry": 1, "sure": 99}                         # MAFEX is readable: other makers aren't offered
    assert (await flow.run()).sku is None and "pick" not in flow.calls


async def test_search_never_makes_it_worse(flow):
    for second in (None, FOUND | {"identified": False}, FOUND | {"maker": "", "fields": {}, "title_confidence": 10},
                   FOUND | {"maker_basis": "unknown", "fields": {}, "title_confidence": 10}):
        flow.second = second
        r = await flow.run()
        assert (r.title, r.attrs) == ("Invincible Figure", {"type": "Action figure", "franchise": "Invincible"})
    flow.first, flow.second = FULL | {"title_confidence": 60}, FOUND | {"maker": "", "title_confidence": 80}
    assert (await flow.run()).attrs["brand"] == "Mafex (Medicom)"                   # it found no maker: the readable one stays
    flow.first, flow.second = {"identified": False}, FOUND
    assert (await flow.run()).attrs["brand"] == "Jada Toys"                         # a refused photo can be rescued
    flow.second = FOUND | {"identified": False}
    assert not (await flow.run()).identified


async def test_near_matches_and_step_costs(client, db, ai, monkeypatch):
    from app.services.catalogue import near_matches
    from tests.test_integration_admin_console import make_admin

    for sku, t in (("N1", "S.H.Figuarts Spider-Man Advanced Suit (Marvel's Spider-Man)"), ("N2", "Hot Toys Iron Man")):
        db.add(Catalogue(sku=sku, title=t, norm_title=norm_title(t), brand="X", category="figures", tone="ink", est_retail_price=0))
    await db.commit()
    assert [c.sku for c in await near_matches(db, "figures", norm_title("Spider-Man (Advanced Suit) Action Figure"))] == ["N1"]

    u, boss = [await signup_verified(client, h) for h in ("seeker1", "boss7")]
    await make_admin(db, "boss7")
    steps = [{"step": "database", "model": "gemini-3.1-flash-lite", "input_tokens": 0, "output_tokens": 0},
             {"step": "search", "model": "gemini-helium", "input_tokens": 1_000_000, "output_tokens": 0}]
    use = {"model": "gemini-3.1-flash-lite", "input_tokens": 1_000_000, "output_tokens": 0, "steps": steps}

    async def found(image):
        return scanner.interpret(FULL, **use)

    async def refused(image):
        return scanner.Reading(False, **use)
    monkeypatch.setattr(scanner, "_ask", found)
    s = (await do_scan(client, ai, u)).json()
    assert s["result"]["searched"] is True and "steps" not in s["result"]
    monkeypatch.setattr(scanner, "_ask", refused)
    s = (await do_scan(client, ai, u)).json()
    assert (s["status"], s["result"], s["charged"]) == ("unidentified", None, False)
    rep = (await client.get("/v1/admin/console/scans", headers=boss["headers"])).json()
    assert rep["searched"] == 2 and rep["users"][0]["scans"] == 2 and rep["users"][0]["cost_inr"] == rep["days"][0]["cost_inr"] == 315.0
    assert [x["cost_inr"] for x in rep["recent"]] == [157.5, 157.5] and [m["scans"] for m in rep["models"]] == [2, 2, 2]
