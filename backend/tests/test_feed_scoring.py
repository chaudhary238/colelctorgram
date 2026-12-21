"""For You ranking (routers/feed.py): time comes first; follow, interest and recent
engagement only add a bounded number of hours. Founder decision 2026-11-01.
"""
import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from sqlalchemy import update

from app.models.post import PostLike
from app.routers.feed import _engagement_bonus, _score
from app.services import feed_cache
from tests.conftest import signup_verified

NOW = datetime(2026, 11, 1, 12, 0, tzinfo=timezone.utc)
FRIEND = str(uuid.uuid4())
STRANGER = str(uuid.uuid4())
ME = str(uuid.uuid4())


def post(hours_old: float, author: str = STRANGER, category: str = "figures") -> SimpleNamespace:
    return SimpleNamespace(user_id=author, category=category, created_at=NOW - timedelta(hours=hours_old))


def score(p: SimpleNamespace, interests: tuple[str, ...] = ("figures",), engagement: int = 0) -> float:
    return _score(p, set(interests), {FRIEND}, ME, engagement)


def test_newer_post_outranks_older_when_nothing_else_differs():
    assert score(post(1)) > score(post(2))


def test_follow_outweighs_interest():
    followed_off_topic = score(post(1, FRIEND, "diecast"))
    stranger_on_topic = score(post(1, STRANGER, "figures"))
    assert followed_off_topic > stranger_on_topic


def test_own_post_ranks_exactly_like_a_followed_author():
    assert score(post(3, ME)) == score(post(3, FRIEND))


def test_bonuses_are_worth_the_agreed_hours():
    base = score(post(0), interests=())
    assert score(post(0, FRIEND), interests=()) - base == pytest.approx(12)
    assert score(post(0)) - base == pytest.approx(6)


def test_engagement_is_log_scaled_and_capped():
    assert _engagement_bonus(0) == 0
    assert _engagement_bonus(6) == pytest.approx(5.07, abs=0.01)
    assert _engagement_bonus(99) == pytest.approx(12)
    assert _engagement_bonus(100_000) == 12


def test_nothing_over_30_hours_old_beats_a_brand_new_post():
    best_old = score(post(30.5, FRIEND), engagement=1_000_000)
    brand_new = score(post(0), interests=())
    assert best_old < brand_new


def test_score_is_stable_between_requests():
    p = post(5)
    assert score(p) == score(p)


async def _post(client, headers, category="figures"):
    r = await client.post("/v1/posts", headers=headers, json={
        "type": "showcase", "body": "shelf update", "images": [], "category": category})
    assert r.status_code == 201, r.text
    return r.json()["id"]


async def _foryou(client, headers, query=""):
    r = await client.get(f"/v1/feed?sort=foryou{query}", headers=headers)
    assert r.status_code == 200, r.text
    return [p["id"] for p in r.json()["items"]]


@pytest.mark.asyncio
async def test_recent_reactions_lift_a_post_but_own_and_old_ones_do_not(client, db):
    author = await signup_verified(client, "rankauthor")
    fan1 = await signup_verified(client, "rankfan1")
    fan2 = await signup_verified(client, "rankfan2")
    viewer = await signup_verified(client, "rankviewer")
    liked = await _post(client, author["headers"])
    self_liked = await _post(client, author["headers"])
    stale = await _post(client, author["headers"])
    plain = await _post(client, author["headers"])

    await client.post(f"/v1/posts/{self_liked}/like", headers=author["headers"])
    for headers in (fan1["headers"], fan2["headers"]):
        await client.post(f"/v1/posts/{liked}/like", headers=headers)
        await client.post(f"/v1/posts/{stale}/like", headers=headers)
    await db.execute(update(PostLike).where(PostLike.post_id == uuid.UUID(stale)).values(
        created_at=datetime.now(timezone.utc) - timedelta(hours=49)))
    await db.commit()
    feed_cache.invalidate()

    ids = await _foryou(client, viewer["headers"])
    assert ids[0] == liked
    # Newest-first among posts with no counted engagement.
    assert ids.index(plain) < ids.index(stale) < ids.index(self_liked)


@pytest.mark.asyncio
async def test_two_comments_from_one_person_count_once(client):
    author = await signup_verified(client, "chatauthor")
    fan = await signup_verified(client, "chatfan")
    fan2 = await signup_verified(client, "chatfan2")
    viewer = await signup_verified(client, "chatviewer")
    argued = await _post(client, author["headers"])
    discussed = await _post(client, author["headers"])
    for _ in range(3):
        await client.post(f"/v1/posts/{argued}/comments", headers=fan["headers"], json={"body": "no"})
    for commenter in (fan, fan2):
        await client.post(f"/v1/posts/{discussed}/comments", headers=commenter["headers"], json={"body": "nice"})
    feed_cache.invalidate()

    ids = await _foryou(client, viewer["headers"])
    assert ids.index(discussed) < ids.index(argued)


@pytest.mark.asyncio
async def test_pin_leads_page_one_for_the_author_only(client):
    author = await signup_verified(client, "pinauthor")
    other = await signup_verified(client, "pinother")
    mine = await _post(client, author["headers"], "tcg")

    for user in (author, other):
        r = await client.patch("/v1/users/me", headers=user["headers"], json={
            "feed_prefs": {"categories": ["figures"], "hide_listings": False}})
        assert r.status_code == 200, r.text
    assert mine not in await _foryou(client, author["headers"])  # filtered out…

    ids = await _foryou(client, author["headers"], f"&pin={mine}")
    assert ids[0] == mine  # …but still shown once
    assert ids.count(mine) == 1
    assert mine not in await _foryou(client, author["headers"], f"&pin={mine}&page=2")

    # Someone else's post can't be pinned.
    assert mine not in await _foryou(client, other["headers"], f"&pin={mine}")


@pytest.mark.asyncio
async def test_customize_categories_filter_for_you_only(client):
    author = await signup_verified(client, "catauthor")
    viewer = await signup_verified(client, "catviewer")
    tcg = await _post(client, author["headers"], "tcg")

    r = await client.patch("/v1/users/me", headers=viewer["headers"], json={"interests": ["figures"]})
    assert r.status_code == 200, r.text
    assert tcg in await _foryou(client, viewer["headers"])  # never saved Customize: all pass

    await client.patch("/v1/users/me", headers=viewer["headers"], json={
        "feed_prefs": {"categories": ["figures", "tcg"], "hide_listings": False}})
    assert tcg in await _foryou(client, viewer["headers"])  # ticked, though not an interest

    await client.patch("/v1/users/me", headers=viewer["headers"], json={
        "feed_prefs": {"categories": ["figures"], "hide_listings": False}})
    assert tcg not in await _foryou(client, viewer["headers"])
    latest = await client.get("/v1/feed?sort=latest", headers=viewer["headers"])
    assert tcg in [p["id"] for p in latest.json()["items"]]  # Explore ignores Customize


@pytest.mark.asyncio
async def test_followed_authors_obey_the_filter_but_show_in_following(client):
    """Founder 2026-12-21: Latest/Hot apply the category filter to people you follow
    too; the Following tab shows all of their posts."""
    friend = await signup_verified(client, "bypassfriend")
    stranger = await signup_verified(client, "bypassstranger")
    viewer = await signup_verified(client, "bypassviewer")
    r = await client.post(f"/v1/users/{friend['handle']}/follow", headers=viewer["headers"])
    assert r.status_code == 200, r.text
    await client.patch("/v1/users/me", headers=viewer["headers"], json={
        "feed_prefs": {"categories": ["figures"], "hide_listings": False}})

    followed_post = await _post(client, friend["headers"], "diecast")
    stranger_post = await _post(client, stranger["headers"], "diecast")

    ids = await _foryou(client, viewer["headers"])
    assert followed_post not in ids
    assert stranger_post not in ids
    r = await client.get("/v1/feed?sort=latest&following_only=true", headers=viewer["headers"])
    assert followed_post in [p["id"] for p in r.json()["items"]]


@pytest.mark.asyncio
async def test_v9_filter_applies_to_hot_and_untagged_always_show(client):
    """v9 Home: the Filter-feed categories apply to Hot (sort=top) as well as Latest.
    Posts with no category always show: the "Other" option was removed (founder QA
    2026-12-21), so an old saved `other: false` no longer hides them."""
    author = await signup_verified(client, "v9author")
    viewer = await signup_verified(client, "v9viewer")
    tcg = await _post(client, author["headers"], "tcg")
    untagged = await _post(client, author["headers"], None)

    async def hot():
        r = await client.get("/v1/feed?sort=top", headers=viewer["headers"])
        assert r.status_code == 200, r.text
        return [p["id"] for p in r.json()["items"]]

    await client.patch("/v1/users/me", headers=viewer["headers"], json={
        "feed_prefs": {"categories": ["figures"], "hide_listings": True}})
    assert tcg not in await hot()
    assert untagged in await hot()

    await client.patch("/v1/users/me", headers=viewer["headers"], json={
        "feed_prefs": {"categories": ["figures"], "other": False, "hide_listings": True}})
    assert tcg not in await hot()
    assert untagged in await hot()             # old `other: false` is ignored
    assert untagged in await _foryou(client, viewer["headers"])
    following = await client.get("/v1/feed?sort=latest&following_only=true", headers=viewer["headers"])
    assert following.status_code == 200


@pytest.mark.asyncio
async def test_v9_multi_category_posts_and_other(client):
    author = await signup_verified(client, "multiauthor")
    viewer = await signup_verified(client, "multiviewer")
    r = await client.post("/v1/posts", headers=author["headers"], json={
        "type": "showcase", "body": "two worlds", "images": [], "categories": ["tcg", "figures", "general"]})
    assert r.status_code == 201, r.text
    both = r.json()["id"]
    r2 = await client.post("/v1/posts", headers=author["headers"], json={"type": "showcase", "body": "chat", "images": []})
    other = r2.json()["id"]
    p = (await client.get(f"/v1/posts/{both}", headers=viewer["headers"])).json()
    assert p["categories"] == ["tcg", "figures"] and p["category"] == "tcg"     # Other dropped beside real ones
    assert (await client.get(f"/v1/posts/{other}", headers=viewer["headers"])).json()["categories"] == ["general"]
    await client.patch("/v1/users/me", headers=viewer["headers"], json={
        "feed_prefs": {"categories": ["figures"], "other": False, "hide_listings": True}})
    ids = await _foryou(client, viewer["headers"])
    assert both in ids                 # matches on its SECOND category
    assert other in ids                # untagged posts always show (no "Other" option)


@pytest.mark.asyncio
async def test_owner_edits_text_photos_and_tag(client):
    """Founder QA 2026-12-21: owners can edit text, photos and the tagged item; the
    post shows edited_at; reviews keep a tag; share cards keep their card."""
    from app.database import AsyncSessionLocal  # noqa: F401  (fixture DB is the app DB)
    author = await signup_verified(client, "editauthor")
    other = await signup_verified(client, "editother")
    r = await client.post("/v1/posts", headers=author["headers"], json={"type": "showcase", "body": "first", "images": []})
    pid = r.json()["id"]
    assert (await client.get(f"/v1/posts/{pid}", headers=author["headers"])).json()["edited_at"] is None

    assert (await client.patch(f"/v1/posts/{pid}", headers=other["headers"], json={"body": "x"})).status_code == 403
    r = await client.patch(f"/v1/posts/{pid}", headers=author["headers"], json={"body": "fixed", "images": ["https://media.scorred.com/a.jpg"]})
    assert r.status_code == 200, r.text
    got = (await client.get(f"/v1/posts/{pid}", headers=author["headers"])).json()
    assert got["body"] == "fixed" and got["images"] == ["https://media.scorred.com/a.jpg"] and got["edited_at"]

    assert (await client.patch(f"/v1/posts/{pid}", headers=author["headers"], json={"ref_sku": "NOPE-404"})).status_code == 404

    card = await client.post("/v1/posts", headers=author["headers"], json={
        "type": "showcase", "body": "my rank", "images": [], "categories": ["general"],
        "share_card": {"kind": "rank", "rank": 3}})
    cid = card.json()["id"]
    assert (await client.patch(f"/v1/posts/{cid}", headers=author["headers"], json={"body": "new caption"})).status_code == 200
    assert (await client.patch(f"/v1/posts/{cid}", headers=author["headers"], json={"images": ["https://media.scorred.com/b.jpg"]})).status_code == 422


# ── Latest ranking (founder 2026-12-21) — services/feed_rank ───────────────────
from app.services.feed_rank import rank_latest  # noqa: E402

_NOW = datetime(2026, 12, 21, 12, tzinfo=timezone.utc)


def _p(hours_ago: float, cat: str | None):
    t = _NOW - timedelta(hours=hours_ago)
    return SimpleNamespace(id=uuid.uuid4(), created_at=t, cats=[cat] if cat else [])


def _rank(posts, **kw):
    return rank_latest(posts, score=lambda p: p.created_at.timestamp() / 3600,
                       real_categories=lambda p: p.cats, now=_NOW, **kw)


def test_chosen_categories_lead_and_other_gets_one_slot_in_four():
    figs = [_p(h, "figures") for h in (5, 6, 7, 8, 9, 10)]
    others = [_p(h, None) for h in (0.5, 1, 1.5)]          # newer than every figure post
    out = _rank(figs + others)
    kinds = ["O" if not p.cats else "F" for p in out]
    assert kinds[:8] == ["F", "F", "F", "O", "F", "F", "F", "O"]


def test_no_chosen_post_in_24h_means_plain_time_order():
    figs = [_p(30, "figures"), _p(40, "figures")]
    others = [_p(h, None) for h in (1, 2, 3, 4, 5)]
    out = _rank(figs + others)
    assert [p.created_at for p in out] == sorted((p.created_at for p in figs + others), reverse=True)


def test_seen_posts_drop_below_unseen_ones():
    a, b, c = _p(1, "figures"), _p(2, "figures"), _p(3, "figures")
    out = _rank([a, b, c], seen={a.id, b.id})
    assert out[0] is c


def test_seed_shuffles_within_a_window_never_across_and_is_stable():
    near = [_p(0.1 * i, "figures") for i in range(1, 9)]    # all within one 3h window
    old = _p(30, "figures")
    orders = {tuple(p.id for p in _rank(near + [old], seed=s)) for s in ("a", "b", "c", "d")}
    assert len(orders) > 1                                  # different visits, different order
    for s in ("a", "b"):
        r1, r2 = _rank(near + [old], seed=s), _rank(near + [old], seed=s)
        assert [p.id for p in r1] == [p.id for p in r2]     # same seed → same order (paging)
        assert r1[-1] is old                                # never jumps over newer windows
