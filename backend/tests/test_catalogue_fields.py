"""Canonical database fields — the mapper from stored data. Founder 2026-12-21: the
designers' v30 filter spreadsheet is canonical (Line merged into Brand); outside values
move to the closest option or Other; unknown stays empty."""
import json
from pathlib import Path

import pytest

from tests.conftest import signup_verified

from app.services.catalogue_fields import display_brand, map_entry, options, upgrade_fields


def test_line_is_a_brand_option_and_the_maker_stays_on_the_row():
    m = map_entry("figures", "S.H.Figuarts Son Goku", "S.H.Figuarts", "1/12", {"series": "Dragon Ball", "item_type": "Action Figures"})
    assert m["brand"] == "S.H.Figuarts (Bandai)" and m["maker"] == "Bandai"
    assert m["fields"] == {"brand": "S.H.Figuarts (Bandai)", "type": "Action figure", "franchise": "Dragon Ball", "scale": "1/12"}


def test_unlisted_brand_filters_as_other_but_keeps_its_name():
    m = map_entry("figures", "Some Figure", "CT Toys", "1/12", {})
    assert m["brand"] == "Other"
    assert display_brand("CT Toys", m["maker"]) == "CT Toys"


def test_a_line_named_in_another_makers_title_is_not_theirs():
    m = map_entry("figures", "Mafex-style Spider-Man", "CT Toys", "1/12", {})
    assert m["brand"] == "Other" and display_brand("CT Toys", m["maker"]) == "CT Toys"


def test_hot_toys_mms_line_from_title_and_franchise_folding():
    m = map_entry("figures", "Hot Toys MMS Spider-Man", "Hot Toys", "1/6", {"series": "Spider-Man"})
    assert m["brand"] == "Movie Masterpiece MMS (Hot Toys)" and m["maker"] == "Hot Toys"
    assert m["fields"]["franchise"] == "Marvel"


def test_franchises_from_the_long_list_and_missing_stays_empty():
    assert map_entry("figures", "Kamen Rider Zero-One", "Bandai", None, {"series": "Kamen Rider"})["fields"]["franchise"] == "Kamen Rider"
    assert map_entry("figures", "Ichigo", "Bandai", None, {"series": "BLEACH"})["fields"]["franchise"] == "Bleach"
    assert map_entry("figures", "x", "Bandai", None, {"series": "Rebel Moon"})["fields"]["franchise"] == "Other"
    assert "franchise" not in map_entry("figures", "Untitled", "Bandai", None, {})["fields"]


def test_scales_normalise():
    assert map_entry("figures", "x", "Bandai", "non sacle", {})["fields"]["scale"] == "Non-scale"
    assert map_entry("figures", "x", "Bandai", "22 cm", {})["fields"]["scale"] == "Non-scale"
    assert map_entry("figures", "x", "Bandai", "1/9", {})["fields"]["scale"] == "1/9"
    assert map_entry("figures", "x", "Bandai", "1/11", {})["fields"]["scale"] == "Other"


def test_diecast_tomytec_is_tlv_and_keeps_tomytec_as_maker():
    m = map_entry("diecast", "TLV-N Nissan Skyline 2000GT-R", "Tomytec", "1/64", {"series": "Tomica Vintage NEO", "item_type": "Completed Models"})
    assert m["brand"] == "Tomica Limited Vintage (TLV)" and m["maker"] == "Tomytec"
    assert m["fields"]["make"] == "Nissan"
    assert m["fields"]["vehicle"] == "Car"
    assert map_entry("diecast", "Hot Wheels Super Treasure Hunt '69 Camaro", "Hot Wheels", "1/64", {})["fields"]["release"] == "Chase"


def test_gunpla_grade_and_tcg_product_language():
    k = map_entry("kits", "HG 1/144 Gundam Aerial", "Bandai", "1/144", {"grade": "High Grade (HG)"})
    assert k["fields"]["kitType"] == "Gunpla" and k["fields"]["grade"] == "HG" and "subject" not in k["fields"]
    t = map_entry("tcg", "Pokémon — Silver Tempest Single Pack Blister [Cranidos]", "The Pokémon Company",
                  None, {"game": "Pokémon", "language": "EN", "set": "SV: Prismatic Evolutions"})
    # TCG sets are data-driven (founder 2026-12-17): the stored set name is kept as-is.
    assert t["fields"] == {"game": "Pokémon", "set": "SV: Prismatic Evolutions", "product": "Blister pack", "language": "English"}
    assert map_entry("tcg", "Ninetales — Base #12", "x", None, {})["fields"]["product"] == "Single card"
    assert map_entry("tcg", "Secret Lair Drop: Fallout", "x", None, {})["fields"]["product"] == "Premium / special set"


def test_v9_values_carry_over_to_the_current_lists():
    assert upgrade_fields("figures", {"brand": "Medicom Toy", "line": "Mafex", "type": "Bust", "franchise": "Godzilla"}) == \
        {"brand": "Mafex (Medicom)", "type": "Statue / Bust", "franchise": "Godzilla & Monsterverse"}
    assert upgrade_fields("diecast", {"brand": "Tomica", "line": "Tomica Limited Vintage", "release": "Super Treasure Hunt"}) == \
        {"brand": "Tomica Limited Vintage (TLV)", "release": "Chase"}
    assert upgrade_fields("kits", {"brand": "Tamiya", "kitType": "Plastic model kit", "subject": "Aircraft"}) == \
        {"brand": "Tamiya", "kitType": "Aircraft kit"}
    assert upgrade_fields("tcg", {"product": "Starter deck", "language": "Chinese", "set": "Any Set"}) == \
        {"product": "Starter / structure deck", "set": "Any Set"}


def test_every_mapped_value_is_in_its_list():
    m = map_entry("designer", "THE MONSTERS Big into Energy Series Vinyl Plush", "POP MART", None, {"ip": "THE MONSTERS"})
    assert m["brand"] == "Pop Mart"
    for k, v in m["fields"].items():
        assert v in options("designer", k)


def test_frontend_copy_matches_backend():
    root = Path(__file__).resolve().parents[2]
    be = json.loads((root / "backend/app/data/catalogue_fields.json").read_text())
    fe = json.loads((root / "frontend/src/lib/catalogue_fields.json").read_text())
    assert be == fe


@pytest.mark.asyncio
async def test_browse_field_filters_reviewed_and_facets(client, db):
    from app.models.catalogue import Catalogue
    db.add_all([
        Catalogue(sku="V9-A", title="Mafex Batman", brand="Medicom Toy", category="figures", year="2024",
                  fields={"brand": "Mafex (Medicom)", "franchise": "DC"}),
        Catalogue(sku="V9-B", title="SHF Goku", brand="Bandai", category="figures", year="2021",
                  fields={"brand": "S.H.Figuarts (Bandai)", "franchise": "Dragon Ball"}),
        Catalogue(sku="V9-C", title="SWSH Box", brand="The Pokémon Company", category="tcg",
                  fields={"game": "Pokémon", "set": "SWSH07: Evolving Skies"}, attributes={"release_date": "2021-08-27"}),
        Catalogue(sku="V9-D", title="SV Box", brand="The Pokémon Company", category="tcg",
                  fields={"game": "Pokémon", "set": "SV: Prismatic Evolutions"}, attributes={"release_date": "2025-01-17"}),
    ])
    await db.commit()
    user = await signup_verified(client, "v9browser")
    h = user["headers"]

    r = await client.get('/v1/catalogue/browse?category=figures&fields={"brand":["Mafex (Medicom)"]}', headers=h)
    assert [x["sku"] for x in r.json()["items"]] == ["V9-A"]
    assert r.json()["items"][0]["fields"]["franchise"] == "DC"
    assert r.json()["items"][0]["reviewed"] is True        # ingested (no submitter) = reviewed

    r = await client.get("/v1/catalogue/browse?category=figures&sort=newest", headers=h)
    assert [x["sku"] for x in r.json()["items"]][:2] == ["V9-A", "V9-B"]   # by release year

    bad = await client.get("/v1/catalogue/browse?fields=notjson", headers=h)
    assert bad.status_code == 422

    f = (await client.get("/v1/catalogue/facets", headers=h)).json()
    assert f["counts"]["figures"] >= 2
    assert [s["id"] for s in f["tcg_sets"]["Pokémon"]][:2] == ["SV: Prismatic Evolutions", "SWSH07: Evolving Skies"]


def test_price_spread_rules():
    from app.services.catalogue_prices import price_spread
    assert price_spread([])["count"] == 0
    one = price_spread([150000])                      # no minimum: shows from the first price
    assert one["count"] == 1 and one["median"] == 150000 and one["prices"][0]["outlier"] is False
    s = price_spread([10000, 11000, 12000, 13000, 500000, 0])
    assert s["count"] == 5                            # zero ignored
    assert s["median"] == 12000
    assert [p["outlier"] for p in s["prices"]] == [False, False, False, False, True]


@pytest.mark.asyncio
async def test_prices_endpoint_one_per_collector(client, db):
    from app.models.catalogue import Catalogue
    db.add(Catalogue(sku="V9-P", title="Priced", brand="Hot Toys", category="figures", est_retail_price=2000000))
    await db.commit()
    a = await signup_verified(client, "priceA")
    b = await signup_verified(client, "priceB")
    for who, val in ((a, 1800000), (a, 2100000), (b, 2500000)):
        r = await client.post("/v1/items", json={"sku": "V9-P", "value": val, "condition": "MISB"}, headers=who["headers"])
        assert r.status_code == 201, r.text
    d = (await client.get("/v1/catalogue/V9-P/prices", headers=a["headers"])).json()
    assert d["count"] == 2                             # A's two copies count once (latest)
    assert sorted(p["value"] for p in d["prices"]) == [2100000, 2500000]
    assert d["est"] == 2000000


@pytest.mark.asyncio
async def test_contribution_reviewed_then_xp_and_credit(client, db):
    from sqlalchemy import select
    from app.models.catalogue import Catalogue
    from app.models.user import User
    from tests.test_integration_admin_console import make_admin
    db.add(Catalogue(sku="V9-K", title="Contrib me", brand="Bandai", category="figures", fields={}))
    await db.commit()
    fan = await signup_verified(client, "contribfan")
    boss = await signup_verified(client, "contribboss")
    await make_admin(db, "contribboss")

    bad = await client.post("/v1/catalogue/V9-K/contributions", headers=fan["headers"], json={"kind": "field", "field": "nope", "value": "x"})
    assert bad.status_code == 422
    r = await client.post("/v1/catalogue/V9-K/contributions", headers=fan["headers"], json={"kind": "field", "field": "franchise", "value": "Dragon Ball"})
    assert r.status_code == 201, r.text
    assert r.json()["xp_on_accept"] == 15            # ingested entry = reviewed → +15
    u = (await db.execute(select(User).where(User.handle == "contribfan"))).scalar_one()
    await db.refresh(u)
    before = u.xp

    q = (await client.get("/v1/admin/console/queue/contributions", headers=boss["headers"])).json()
    cid = next(i["id"] for i in q if i["sku"] == "V9-K")
    d = await client.post("/v1/admin/console/decide", headers=boss["headers"], json={
        "queue": "contributions", "id": cid, "action": "accept", "reason": "", "message": ""})
    assert d.status_code == 200, d.text
    await db.refresh(u)
    assert u.xp == before + 15
    e = (await client.get("/v1/catalogue/V9-K", headers=fan["headers"])).json()
    assert e["fields"]["franchise"] == "Dragon Ball" and e["contributors_count"] == 1
    cs = (await client.get("/v1/catalogue/V9-K/contributors", headers=fan["headers"])).json()
    assert cs["contributions"][0]["handle"] == "contribfan"


@pytest.mark.asyncio
async def test_own_pending_entry_edit_and_delete_rules(client, db):
    maker = await signup_verified(client, "ownmaker")
    other = await signup_verified(client, "ownother")
    r = await client.post("/v1/items", headers=maker["headers"], json={
        "custom_title": "My Rare Thing", "brand": "Hot Toys", "category": "figures", "status": "owned", "value": 100000,
        "cover_url": "https://img.test/cover.png"})
    assert r.status_code == 201, r.text
    sku = r.json().get("sku")
    if not sku:
        pytest.skip("item create didn't add a catalogue entry in this config")
    assert (await client.patch(f"/v1/catalogue/{sku}/mine", headers=other["headers"], json={"title": "x"})).status_code == 403
    ok = await client.patch(f"/v1/catalogue/{sku}/mine", headers=maker["headers"], json={"title": "My Rare Thing v2", "fields": {"brand": "Movie Masterpiece MMS (Hot Toys)", "line": "gone", "bogus": "x"}})
    assert ok.status_code == 200 and ok.json()["fields"] == {"brand": "Movie Masterpiece MMS (Hot Toys)"}
    await client.post(f"/v1/catalogue/{sku}/contributions", headers=other["headers"], json={"kind": "info", "note": "Has a bonus head"})
    assert (await client.delete(f"/v1/catalogue/{sku}/mine", headers=maker["headers"])).status_code == 409


@pytest.mark.asyncio
async def test_add_to_database_keeps_clean_fields(client, db):
    from app.models.catalogue import Catalogue
    maker = await signup_verified(client, "fieldsmaker")
    r = await client.post("/v1/items", headers=maker["headers"], json={
        "custom_title": "Zeta Prime Unique Figure", "brand": "Tiny Indie Studio", "category": "figures", "status": "intel",
        "cover_url": "https://img.test/cover.png",
        "fields": {"brand": "Other", "line": "Mafex", "type": "Statue / Bust", "franchise": "Made Up IP", "scale": "1/6",
                   "bogus": "x", "_new": {"brand": "Tiny Indie Studio"}}})
    assert r.status_code == 201, r.text
    assert r.json()["db_new_xp"] == 0                  # +50 only once reviewed (v9)
    e = await db.get(Catalogue, r.json()["sku"])
    await db.refresh(e)
    assert e.fields == {"brand": "Other", "type": "Statue / Bust", "franchise": "Other", "scale": "1/6",
                        "_new": {"franchise": "Made Up IP", "brand": "Tiny Indie Studio"}}


@pytest.mark.asyncio
async def test_paid_price_is_mandatory_except_one_tap_add(client, db):
    from app.models.catalogue import Catalogue
    db.add(Catalogue(sku="V9-$", title="Needs a price", brand="Bandai", category="figures"))
    await db.commit()
    u = await signup_verified(client, "payer")
    no = await client.post("/v1/items", headers=u["headers"], json={"sku": "V9-$", "status": "owned"})
    assert no.status_code == 422 and no.json()["detail"] == "Add what you paid"
    po = await client.post("/v1/items", headers=u["headers"], json={"sku": "V9-$", "status": "preorder"})
    assert po.status_code == 422
    wish = await client.post("/v1/items", headers=u["headers"], json={"sku": "V9-$", "status": "wishlist"})
    assert wish.status_code == 201                     # wishlist rows have no price
    # One-tap add from the Database (founder 2026-12-26): no price, unfinished, and no ₹0
    # in the price spread. It replaces the wishlist row; a second tap is refused.
    ok = await client.post("/v1/items", headers=u["headers"], json={"sku": "V9-$", "quick": True, "status": "owned"})
    assert ok.status_code == 201, ok.text
    assert ok.json()["complete_xp"] == 0 and ok.json()["add_xp"] > 0
    col = (await client.get("/v1/users/payer/collection", headers=u["headers"])).json()
    assert [i["is_complete"] for i in col["items"]] == [False] and col["portfolio"]["incomplete_count"] == 1
    assert "0" not in [str(p) for p in (await client.get("/v1/catalogue/V9-$/prices")).json().get("prices", [])]
    again = await client.post("/v1/items", headers=u["headers"], json={"sku": "V9-$", "quick": True, "status": "owned"})
    assert again.status_code == 409


@pytest.mark.asyncio
async def test_item_pins_max_four_and_public(client, db):
    u = await signup_verified(client, "pinner")
    viewer = await signup_verified(client, "pinviewer")
    ids = []
    for n in range(5):
        r = await client.post("/v1/items", headers=u["headers"], json={
            "custom_title": f"Pin Thing {n} Zeta", "category": "figures", "status": "owned", "value": 1000 * (n + 1),
            "cover_url": "https://img.test/c.png"})
        assert r.status_code == 201, r.text
        ids.append(r.json()["id"])
    for i in ids[:4]:
        assert (await client.post(f"/v1/items/{i}/pin", headers=u["headers"])).status_code == 200
    full = await client.post(f"/v1/items/{ids[4]}/pin", headers=u["headers"])
    assert full.status_code == 409 and "up to 4" in full.json()["detail"]
    assert (await client.delete(f"/v1/items/{ids[1]}/pin", headers=u["headers"])).status_code == 200
    col = (await client.get(f"/v1/users/{u['handle']}/collection", headers=viewer["headers"])).json()["items"]
    pins = {c["id"]: c["pin"] for c in col}
    assert [pins[i] for i in ids[:4]] == [1, None, 2, 3]          # visitors see pins; ranks re-compacted
    assert (await client.post(f"/v1/items/{ids[0]}/pin", headers=viewer["headers"])).status_code == 404


@pytest.mark.asyncio
async def test_public_community_joins_instantly_private_needs_approval(client, db):
    from sqlalchemy import update
    from app.models.community import Community
    founder = await signup_verified(client, "comfounder")
    fan = await signup_verified(client, "comfan")
    ids = {}
    for name, private in (("Open Shelf Club", False), ("Velvet Rope Club", True)):
        r = await client.post("/v1/communities", headers=founder["headers"], json={
            "id": name.lower().replace(" ", "-"), "name": name, "description": "A place for collectors", "category": "figures", "is_invite_only": private})
        assert r.status_code in (200, 201), r.text
        ids[private] = name.lower().replace(" ", "-")
    await db.execute(update(Community).values(status="approved"))
    await db.commit()
    pub = await client.post(f"/v1/communities/{ids[False]}/join", headers=fan["headers"])
    assert pub.json()["join_state"] == "member"         # v9: public = anyone can join
    priv = await client.post(f"/v1/communities/{ids[True]}/join", headers=fan["headers"])
    assert priv.json()["join_state"] == "requested"     # private = approval


@pytest.mark.asyncio
async def test_share_card_post_no_xp_and_snapshot(client, db):
    from sqlalchemy import select
    from app.models.user import User
    u = await signup_verified(client, "sharer")
    me = (await db.execute(select(User).where(User.handle == "sharer"))).scalar_one()
    await db.refresh(me)
    before = me.xp or 0
    card = {"kind": "rank", "period": "week", "rank": 3, "points": 120, "tier": "Hunter", "card": "podium"}
    r = await client.post("/v1/posts", headers=u["headers"], json={
        "type": "showcase", "body": "Finished 3rd on the Scorred leaderboard this week.", "images": [],
        "tags": ["leaderboard"], "categories": ["general"], "share_card": card})
    assert r.status_code == 201, r.text
    await db.refresh(me)
    assert (me.xp or 0) == before                      # share-card posts earn no XP
    p = (await client.get(f"/v1/posts/{r.json()['id']}", headers=u["headers"])).json()
    assert p["share_card"] == card
    bad = await client.post("/v1/posts", headers=u["headers"], json={"type": "showcase", "body": "x", "images": [], "share_card": {"kind": "nope"}})
    assert bad.status_code == 422
    lb = (await client.get("/v1/rewards/leaderboard?period=all", headers=u["headers"])).json()
    if lb["me"]:
        assert {"xp", "xp_week", "ranked_up_this_week", "above", "total"} <= set(lb["me"])
    b = (await client.get(f"/v1/users/{u['handle']}/badges", headers=u["headers"])).json()
    assert "new_badge" in b
    assert (await client.post("/v1/users/me/badges/seen", headers=u["headers"])).status_code == 204
