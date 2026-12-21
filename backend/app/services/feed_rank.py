"""Latest feed ranking (founder 2026-12-21; replaces the 2026-11-01 lock).

The score is still "publish time in hours, plus bounded boosts" (feed.py `_score`:
follow/own +12h, interest +6h, recent engagement up to +12h). On top of that:

1. **Chosen categories lead.** The viewer's categories (their Filter feed pick, or all
   five) fill the feed; posts with no category ("Other": chat, meetups, rank cards) get
   at most 1 slot in every 4. If NO chosen-category post is from the last 24h, the feed
   is plain time order instead, so fresh "Other" posts can lead and the screen is never
   stale.
2. **Unseen first.** The app sends the posts it showed at the top of the last visit
   (`seen`, kept 24h on the device); they rank SEEN_PENALTY_HOURS lower, so a refresh
   or reopen opens on something new.
3. **A little shuffle per visit.** Each visit sends a new `seed`. Posts whose scores sit
   in the same SHUFFLE_WINDOW_HOURS window swap order by a seeded hash, and the "Other"
   slots draw from the last day's Other posts in seeded order rather than newest-first.
   Old posts never jump over new ones; the same seed gives the same order, so page 2
   continues page 1.

Pure functions over the cached candidate list: no queries, no writes.
"""
from __future__ import annotations

import hashlib
import math
import uuid
from datetime import datetime, timedelta
from typing import Callable, Iterable

OTHER_EVERY = 4               # at most 1 "Other" post in every 4 slots
FRESH_WINDOW = timedelta(hours=24)
SEEN_PENALTY_HOURS = 12.0
SHUFFLE_WINDOW_HOURS = 3.0
SEEN_MAX = 60


def parse_seen(raw: str | None) -> set[uuid.UUID]:
    out: set[uuid.UUID] = set()
    for part in (raw or "").split(",")[:SEEN_MAX]:
        try:
            out.add(uuid.UUID(part.strip()))
        except ValueError:
            continue
    return out


def _jitter(seed: str, post_id) -> int:
    return int.from_bytes(hashlib.sha256(f"{seed}:{post_id}".encode()).digest()[:8], "big")


def rank_latest(
    posts: Iterable,
    *,
    score: Callable[[object], float],
    real_categories: Callable[[object], list[str]],
    now: datetime,
    seen: set[uuid.UUID] | None = None,
    seed: str = "",
) -> list:
    seen = seen or set()

    def adjusted(p) -> float:
        return score(p) - (SEEN_PENALTY_HOURS if p.id in seen else 0.0)

    def key(p):
        s = adjusted(p)
        if not seed:
            return (s, 0)
        # Same window → seeded order; across windows, the newer window still wins.
        return (math.floor(s / SHUFFLE_WINDOW_HOURS), _jitter(seed, p.id))

    ordered = sorted(posts, key=key, reverse=True)
    # The category filter already ran, so every post that has a category is one the
    # viewer chose; "Other" is the posts with none.
    picked, other = [], []
    for p in ordered:
        (picked if real_categories(p) else other).append(p)

    if not any(now - p.created_at <= FRESH_WINDOW for p in picked):
        return ordered

    # Other slots rotate: the last day's unseen Other posts in seeded order first, then
    # the rest by score.
    recent = [p for p in other if now - p.created_at <= FRESH_WINDOW and p.id not in seen]
    if seed:
        recent.sort(key=lambda p: _jitter(seed + ":other", p.id), reverse=True)
    recent_ids = {p.id for p in recent}
    other = recent + [p for p in other if p.id not in recent_ids]

    out: list = []
    i = j = 0
    while i < len(picked) or j < len(other):
        if j < len(other) and ((len(out) + 1) % OTHER_EVERY == 0 or i >= len(picked)):
            out.append(other[j]); j += 1
        else:
            out.append(picked[i]); i += 1
    return out
