"""One private switch for the whole collection (design v9, founder 2026-12-22)."""
import importlib.util
from pathlib import Path

import pytest
from sqlalchemy import text

from tests.conftest import signup_verified


async def _collector(client, db, handle):
    from app.models.catalogue import Catalogue
    db.add(Catalogue(sku=f"PRIV-{handle}", title="Quiet Grail", brand="Bandai", category="figures"))
    await db.commit()
    u = await signup_verified(client, handle)
    r = await client.post("/v1/items", headers=u["headers"], json={
        "sku": f"PRIV-{handle}", "status": "owned", "value": 250000, "condition": "misb"})
    assert r.status_code == 201, r.text
    p = await client.post("/v1/posts", headers=u["headers"], json={
        "type": "post", "title": "Shelf day", "body": "New shelf", "category": "figures", "categories": ["figures"]})
    assert p.status_code == 201, p.text
    return u, r.json()["id"], f"PRIV-{handle}"


async def _sees(client, viewer, owner, item_id, sku):
    h, base = viewer["headers"], f"/v1/users/{owner['handle']}"
    col = (await client.get(f"{base}/collection", headers=h)).json()
    return {
        "hidden": (await client.get(base, headers=h)).json()["collection_hidden"],
        "items": len(col["items"]),
        "portfolio": col["portfolio"] is not None,
        "posts": len((await client.get(f"{base}/posts", headers=h)).json()["items"]),
        "item": (await client.get(f"/v1/items/{item_id}", headers=h)).status_code,
        "in_owners": owner["handle"] in [p["handle"] for p in (
            await client.get(f"/v1/catalogue/{sku}/people", headers=h)).json()["items"]],
    }

OPEN = {"hidden": False, "items": 1, "portfolio": True, "posts": 1, "item": 200, "in_owners": True}
SHUT = {"hidden": True, "items": 0, "portfolio": False, "posts": 0, "item": 404, "in_owners": False}


async def _set(client, u, v):
    return await client.patch("/v1/users/me", headers=u["headers"], json={"privacy_portfolio": v})


@pytest.mark.asyncio
async def test_private_collection_hides_everything_from_visitors(client, db):
    owner, item, sku = await _collector(client, db, "quietone")
    visitor = await signup_verified(client, "nosyone")
    assert await _sees(client, visitor, owner, item, sku) == OPEN
    assert (await _set(client, owner, "private")).status_code == 200
    assert await _sees(client, visitor, owner, item, sku) == SHUT
    assert await _sees(client, owner, owner, item, sku) == OPEN
    assert (await _set(client, owner, "public")).status_code == 200
    assert await _sees(client, visitor, owner, item, sku) == OPEN


@pytest.mark.asyncio
async def test_followers_only_collection(client, db):
    owner, item, sku = await _collector(client, db, "semiquiet")
    visitor = await signup_verified(client, "maybefan")
    await _set(client, owner, "followers")
    assert await _sees(client, visitor, owner, item, sku) == SHUT
    await client.post(f"/v1/users/{owner['handle']}/follow", headers=visitor["headers"])
    assert await _sees(client, visitor, owner, item, sku) == OPEN


@pytest.mark.asyncio
async def test_item_for_sale_stays_open_and_bad_value_rejected(client, db):
    from app.models.listing import Listing
    owner, item, sku = await _collector(client, db, "quietseller")
    visitor = await signup_verified(client, "buyerone")
    assert (await _set(client, owner, "nope")).status_code == 422
    await _set(client, owner, "private")
    r = await client.post("/v1/listings", headers=owner["headers"], json={
        "item_id": item, "sku": sku, "price": 300000, "condition": "misb", "ships_from_city": "Mumbai"})
    assert r.status_code == 201, r.text
    assert (await db.get(Listing, r.json()["id"])).status == "available"
    assert (await client.get(f"/v1/items/{item}", headers=visitor["headers"])).status_code == 200


@pytest.mark.asyncio
async def test_migration_keeps_hidden_things_hidden(client, db):
    path = next((Path(__file__).parents[1] / "alembic/versions").glob("b4d8f2a6c9e3_*.py"))
    spec = importlib.util.spec_from_file_location("mig", path)
    mig = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mig)
    prefs = {"mgrid": '{"collection_views":{"grid":"private","list":"public"}}',
             "mposts": '{"collection_views":{"posts":"private"}}',
             "mopen": '{"collection_views":{"grid":"public"}}',
             "mnone": '{"wishlist":"private"}', "mnull": None}
    for h, p in prefs.items():
        await signup_verified(client, h)
        await db.execute(text("UPDATE users SET privacy_prefs = CAST(:p AS jsonb) WHERE handle = :h"), {"p": p, "h": h})
    await db.execute(text(mig.UPGRADE_SQL))
    await db.commit()
    got = dict((await db.execute(text("SELECT handle, privacy_portfolio FROM users"))).all())
    assert got == {"mgrid": "private", "mposts": "private", "mopen": "public", "mnone": "public", "mnull": "public"}
