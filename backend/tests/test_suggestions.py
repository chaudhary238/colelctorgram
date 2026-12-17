"""Home "Collectors to follow" — a daily per-user draw from recently active people.

The pool is shared and cached; the pick is per viewer, seeded by viewer + date, so
the same faces show all day and a new set the next day. Staff are never suggested.
"""
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app.models.user import User
from app.services import suggestions
from app.services.suggestions import Candidate, _weighted_pick, day_seed
from tests.conftest import signup_verified

pytestmark = pytest.mark.asyncio


@pytest.fixture(autouse=True)
def _fresh_pool():
    suggestions.reset_pool()
    yield
    suggestions.reset_pool()


async def _post(client, headers, body="hello collectors"):
    r = await client.post("/v1/posts", json={"type": "discussion", "body": body}, headers=headers)
    assert r.status_code == 201, r.text


async def _suggested(client, headers, limit=8) -> list[str]:
    r = await client.get(f"/v1/users/me/suggested?limit={limit}", headers=headers)
    assert r.status_code == 200, r.text
    return [u["handle"] for u in r.json()]


async def _set(db, uid, **fields):
    u = (await db.execute(select(User).where(User.id == uuid.UUID(uid)))).scalar_one()
    for k, v in fields.items():
        setattr(u, k, v)
    await db.commit()


async def test_staff_are_never_suggested(client, db):
    ann = await signup_verified(client, "ann")
    boss = await signup_verified(client, "boss")
    await _set(db, boss["id"], is_admin=True)
    await _post(client, boss["headers"], "official news")  # active, still excluded

    assert "boss" not in await _suggested(client, ann["headers"])


async def test_active_people_come_before_the_quiet_fallback(client, db):
    ann = await signup_verified(client, "ann")
    ben = await signup_verified(client, "ben")
    quiet = await signup_verified(client, "quiet")
    await _set(db, quiet["id"], followers_count=500)  # popular but inactive
    await _post(client, ben["headers"])

    assert await _suggested(client, ann["headers"], limit=1) == ["ben"]
    # the fallback still tops up a small pool, staff-free
    assert await _suggested(client, ann["headers"], limit=2) == ["ben", "quiet"]


async def test_followed_and_blocked_people_are_left_out(client):
    ann = await signup_verified(client, "ann")
    ben = await signup_verified(client, "ben")
    cat = await signup_verified(client, "cat")
    for u in (ben, cat):
        await _post(client, u["headers"])
    assert (await client.post("/v1/users/ben/follow", headers=ann["headers"])).status_code in (200, 201, 204)
    assert (await client.post(f"/v1/blocks?target_id={cat['id']}", headers=ann["headers"])).status_code in (200, 201, 204)

    got = await _suggested(client, ann["headers"])
    assert "ben" not in got and "cat" not in got and "ann" not in got


def _cands(n: int) -> list[tuple[float, Candidate]]:
    return [
        (1.0 + i % 3, Candidate(id=uuid.UUID(int=i + 1), handle=f"u{i}", name=f"U{i}", avatar_url=None, city=None,
                                followers_count=0, interests=frozenset(), last_post_at=None))
        for i in range(n)
    ]


async def test_same_set_all_day_new_set_on_other_days():
    import random
    me = uuid.uuid4()
    morning = datetime(2026, 12, 17, 3, 0, tzinfo=timezone.utc)
    evening = datetime(2026, 12, 17, 17, 0, tzinfo=timezone.utc)  # still the 17th in IST (22:30)
    pick = lambda when: [c.handle for c in _weighted_pick(_cands(15), 3, random.Random(day_seed(me, when)))]

    assert pick(morning) == pick(evening)
    days = {tuple(pick(morning + timedelta(days=d))) for d in range(7)}
    assert len(days) > 1  # rotates across the week
    assert all(len(set(p)) == 3 for p in days)  # never the same person twice in a set
