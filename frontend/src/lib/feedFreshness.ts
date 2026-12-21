/**
 * Latest feed freshness (founder 2026-12-21) — the device side of services/feed_rank.py.
 *
 * - **Seen**: the posts shown at the top of each visit are remembered here (localStorage,
 *   24h, up to 60). The next visit sends them so the server moves them down and the feed
 *   opens on something new.
 * - **Seed**: every fresh load of Latest gets a new random seed, which shuffles posts
 *   within the same few hours. The seed and the seen list are pinned for the visit
 *   (sessionStorage) so scrolling to page 2 continues page 1 instead of reshuffling.
 *
 * Coming back from a post restores the feed snapshot instead (lib/feedSnapshot), so a
 * "back" never reshuffles.
 */

const SEEN_KEY = "scorred:feed-seen";
const VISIT_KEY = "scorred:feed-visit";
const SEEN_TTL_MS = 24 * 60 * 60 * 1000;
const SEEN_MAX = 60;
/** How many of a visit's first posts count as "seen at the top". */
export const SEEN_TOP = 10;

type Seen = { id: string; t: number }[];

function readSeen(): Seen {
  try {
    const raw = JSON.parse(localStorage.getItem(SEEN_KEY) || "[]") as Seen;
    const now = Date.now();
    return Array.isArray(raw) ? raw.filter((e) => e && typeof e.id === "string" && now - e.t < SEEN_TTL_MS) : [];
  } catch {
    return [];
  }
}

/** Remember the top posts of this visit (newest first, deduped, capped). */
export function rememberSeen(ids: string[]): void {
  try {
    const now = Date.now();
    const fresh = ids.slice(0, SEEN_TOP).map((id) => ({ id, t: now }));
    const kept = readSeen().filter((e) => !fresh.some((f) => f.id === e.id));
    localStorage.setItem(SEEN_KEY, JSON.stringify([...fresh, ...kept].slice(0, SEEN_MAX)));
  } catch { /* storage full or blocked — the feed just won't skip seen posts */ }
}

export interface FeedVisit { seed: string; seen: string[] }

/** Start a new visit: a new seed, and the posts seen before it. */
export function startFeedVisit(): FeedVisit {
  const seed = Math.random().toString(36).slice(2, 12);
  const visit = { seed, seen: readSeen().map((e) => e.id) };
  try { sessionStorage.setItem(VISIT_KEY, JSON.stringify(visit)); } catch { /* ignore */ }
  return visit;
}

/** The current visit (for page 2+), or null when there isn't one. */
export function currentFeedVisit(): FeedVisit | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(VISIT_KEY) || "null") as FeedVisit | null;
    return v && typeof v.seed === "string" && Array.isArray(v.seen) ? v : null;
  } catch {
    return null;
  }
}
