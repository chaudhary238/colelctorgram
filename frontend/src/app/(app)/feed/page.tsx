"use client";

// Home feed — design_v9 FeedView.jsx (founder 2026-12-17).
//
// Home has two top tabs, For You · Communities (HomeTabs; Communities is /community).
// Under For You sits a chip row: Latest · Hot · Following, plus a labelled Filter pill.
//  - Latest  = sort=foryou. v9 calls the first chip "Latest" (pure newest-first), but the
//    founder kept the LOCKED For You ranking (time-first, +12 follow/own, +6 interest,
//    engagement ≤+12) behind the new label — it already reads newest-first.
//  - Hot     = sort=top (engagement).
//  - Following = following_only, newest first.
//  - Filter  = v9's standalone pill (reverses the QA 2026-08-04 rejection of a standalone
//    sliders button — v9 adopted fully). It opens the Customize-feed panel for now; the
//    shared filter sheet replaces that panel in the Home rebuild. Red count when the
//    prefs differ from the defaults (all categories, listings hidden).
// The old Explore tab is gone.
//
// Posts render as a 2-column tile grid (FeedTile.tsx). Events left the stream — they show
// only as a suggestion card. Suggestion cards (collectors, an event, a community) break
// the grid after every 6th tile in Latest, each once, each with ✕ (v9 code says 6; its
// changelog says 5). The "Filter feed" sheet holds Categories (5 + Other) and "Hide
// marketplace listings"; v9 removed Sort, Reset and Suggestions from it (15 Dec).
// Categories default to ALL when unset (ours) — v9 seeds them from your interests; the
// ranking already boosts interests, so we don't also hide the rest.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { SlidersHorizontal, Check } from "lucide-react";
import { HomeTabs } from "@/components/HomeTabs";
import { api } from "@/lib/api";
import { useUser, AuthUser } from "@/lib/auth-context";
import { ApiPost, ApiListing, ApiEvent, ApiCommunity } from "@/components/cards";
import { FeedGrid, measureTiles, restoreTileHeights, type FeedItem } from "@/components/FeedTile";
import { SuggestionCard, PeopleRow, readDismissed, writeDismissed, loadSuggested, type RecKind, type SuggestedUser } from "@/components/FeedSuggestions";
import { cn } from "@/lib/utils";
import { ADD_CATEGORIES } from "@/lib/catalog";
import {
  MAX_SNAPSHOT_POSTS, clearJustPosted, readFeedSnapshot, readJustPosted, writeFeedSnapshot,
} from "@/lib/feedSnapshot";
import { currentFeedVisit, rememberSeen, startFeedVisit, type FeedVisit } from "@/lib/feedFreshness";
import { onFollowChange } from "@/lib/followSync";
import { markPrimaryReady, useSecondaryReady } from "@/lib/loadOrder";
import { usePullRefresh } from "@/lib/pullRefresh";

type StreamItem = FeedItem;

const TABS = [
  { id: "foryou", label: "Latest" },
  { id: "hot", label: "Hot" },
  { id: "following", label: "Following" },
] as const;

type Tab = (typeof TABS)[number]["id"];

// Founder order (2026-12-26): figures → diecast → tcg → kits → designer.
// Shared list — see lib/catalog.ts; one wording per category app-wide (Change Spec §4.2).
const CATEGORIES = ADD_CATEGORIES;

const PAGE_SIZE = 20;

function buildFeedQuery(tab: Tab, page: number, pin?: string | null, visit?: FeedVisit | null): string {
  const params = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
  params.set("sort", tab === "foryou" ? "foryou" : tab === "hot" ? "top" : "latest");
  if (tab === "following") params.set("following_only", "true");
  if (pin) params.set("pin", pin);
  // Latest only (founder 2026-12-21): the visit's shuffle seed and the posts seen last
  // time, so a refresh or reopen opens on something new (lib/feedFreshness).
  if (tab === "foryou" && visit) {
    params.set("seed", visit.seed);
    if (visit.seen.length) params.set("seen", visit.seen.join(","));
  }
  return `/feed?${params.toString()}`;
}

// The 5 collectible categories. Founder QA 2026-12-21: v9's "Other" chip is gone —
// posts without a category (chat, rank cards, meetups) always show in Latest and Hot,
// and this filter only narrows the tagged ones.
const POST_CATS = CATEGORIES.map((c) => ({ id: c.id as string, label: c.short as string }));

/** v9 "Filter feed" sheet: Categories (incl. Other) + Hide marketplace listings. */
function FeedFilterSheet({ user, onSaved, onClose }: {
  user: AuthUser | null;
  onSaved: (u: AuthUser) => void;
  onClose: () => void;
}) {
  const prefs = user?.feed_prefs as { categories?: string[]; hide_listings?: boolean; other?: boolean } | null | undefined;
  // No saved selection means every category (what the server filters on).
  const initial = new Set<string>(prefs?.categories?.length ? prefs.categories : CATEGORIES.map((c) => c.id));
  const [cats, setCats] = useState<Set<string>>(initial);
  const [hide, setHide] = useState(prefs?.hide_listings ?? true);
  const [saving, setSaving] = useState(false);
  const allOn = POST_CATS.every((c) => cats.has(c.id));
  const toggle = (id: string) => setCats((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  async function save() {
    setSaving(true);
    try {
      const picked = CATEGORIES.map((c) => c.id as string).filter((id) => cats.has(id));
      const feed_prefs = {
        // Every collectible category ticked = no category filter (stored as []).
        categories: picked.length === CATEGORIES.length ? [] : picked,
        hide_listings: hide,
      };
      const updated = await api.patch<AuthUser>("/users/me", { feed_prefs });
      onSaved(updated ?? ({ ...(user as AuthUser), feed_prefs }));
    } catch (e) {
      console.error(e);
    } finally {
      setSaving(false);
      onClose();
    }
  }

  const lbl: React.CSSProperties = { fontSize: 11, fontWeight: 700, letterSpacing: "0.07em", textTransform: "uppercase", color: "var(--ink-faint)", margin: "16px 0 8px" };
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label="Filter feed">
      <div onClick={onClose} style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,0.4)" }} />
      <div className="relative w-full sm:rounded-[20px]" style={{ maxWidth: 480, maxHeight: "86%", overflowY: "auto", background: "var(--paper)", borderRadius: "20px 20px 0 0", padding: "10px 18px calc(22px + env(safe-area-inset-bottom))", boxShadow: "var(--shadow-4)" }}>
        <div style={{ width: 36, height: 4, borderRadius: 999, background: "var(--border-strong)", margin: "0 auto 12px" }} />
        <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 18, color: "var(--ink)" }}>Filter feed</div>

        <div style={{ ...lbl, display: "flex", justifyContent: "space-between" }}>
          <span>Categories</span>
          <button type="button" onClick={() => setCats(allOn ? new Set() : new Set(POST_CATS.map((c) => c.id)))}
            style={{ border: 0, background: "none", cursor: "pointer", padding: 0, fontFamily: "var(--font-body)", fontSize: 12, fontWeight: 600, color: "var(--ink-mute)", textTransform: "none", letterSpacing: 0 }}>
            {allOn ? "Clear all" : "Select all"}
          </button>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 6 }}>
          {POST_CATS.map((c) => {
            const on = cats.has(c.id);
            return (
              <button key={c.id} type="button" onClick={() => toggle(c.id)} aria-pressed={on}
                style={{ height: 34, padding: "0 8px", borderRadius: 999, cursor: "pointer", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0,
                  fontFamily: "var(--font-body)", fontSize: 13, fontWeight: on ? 700 : 600,
                  border: `1px solid ${on ? "var(--ink)" : "var(--border-strong)"}`, background: on ? "var(--ink)" : "var(--paper)", color: on ? "#fff" : "var(--ink-soft)" }}>
                {c.label}
              </button>
            );
          })}
        </div>
        <div style={{ fontSize: 11.5, color: "var(--ink-faint)", marginTop: 8 }}>
          Posts without a category, like chat and rank cards, always show. So do people you follow.
        </div>

        <div style={lbl}>Show</div>
        <button type="button" role="checkbox" aria-checked={hide} onClick={() => setHide((h) => !h)}
          style={{ display: "flex", alignItems: "center", gap: 13, width: "100%", textAlign: "left", border: "none", background: "none", cursor: "pointer", padding: "9px 0" }}>
          <span style={{ width: 24, height: 24, borderRadius: 7, flexShrink: 0, border: `1.5px solid ${hide ? "var(--stamp-red)" : "var(--border-strong)"}`, background: hide ? "var(--stamp-red)" : "transparent", color: "var(--paper)", display: "flex", alignItems: "center", justifyContent: "center" }}>
            {hide && <Check size={15} strokeWidth={3} />}
          </span>
          <span style={{ display: "flex", flexDirection: "column", gap: 2, flex: 1, minWidth: 0 }}>
            <span style={{ fontSize: 15, fontWeight: 500, lineHeight: 1.3, color: "var(--ink)" }}>Hide marketplace listings</span>
            <span style={{ fontSize: 11.5, lineHeight: 1.35, color: "var(--ink-faint)" }}>Posts only, no for-sale cards</span>
          </span>
        </button>

        <button type="button" onClick={save} disabled={saving || cats.size === 0}
          style={{ width: "100%", marginTop: 14, height: 48, borderRadius: 12, border: "none", background: "var(--stamp-red)", color: "#fff", fontFamily: "var(--font-body)", fontWeight: 700, fontSize: 15, cursor: "pointer", opacity: saving || cats.size === 0 ? 0.6 : 1 }}>
          {saving ? "Saving…" : "Show results"}
        </button>
      </div>
    </div>
  );
}

export default function FeedPage() {
  const { user, setUser } = useUser();

  // NOTE (hydration): the snapshot lives in sessionStorage, which the SERVER cannot see.
  // Seeding these useState calls from it — which is what this used to do, via a lazy
  // initializer — meant the server rendered skeletons while the first client render
  // rendered restored posts, and React threw "Hydration failed … server rendered HTML
  // didn't match the client" on every reload that had a snapshot. So the first client
  // render must match the server exactly (empty + loading), and the snapshot is applied
  // in a LAYOUT effect below: it runs before paint, so there's still no visible flash.
  const [tab, setTab] = useState<Tab>("foryou");
  const [customOpen, setCustomOpen] = useState(false);
  const [posts, setPosts] = useState<ApiPost[]>([]);
  const [listings, setListings] = useState<ApiListing[]>([]);
  const [events, setEvents] = useState<ApiEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  // bump to refetch after Customize-feed save (For You filter is server-side)
  const [prefsVersion, setPrefsVersion] = useState(0);
  // Gate for the fetch effect: stays false until the restore below has had its say, so
  // a snapshot can never lose a race with a page-1 fetch.
  const [restoreChecked, setRestoreChecked] = useState(false);
  // When we've rehydrated posts from a snapshot, remember which tab/prefs
  // combo they belong to so the fetch effect can skip refetching it — kept as a
  // key (not a one-shot boolean) so React StrictMode's double-invoke doesn't
  // wipe the restored posts by refetching page 1.
  const restoredKeyRef = useRef<string | null>(null);

  const hideListings = user?.feed_prefs?.hide_listings ?? true;
  // Filter pill count: prefs that differ from the defaults (every category, listings
  // hidden). A saved `other: false` no longer filters anything, so it doesn't count.
  const prefCats = user?.feed_prefs?.categories ?? [];
  const nFilters = (prefCats.length > 0 && prefCats.length < CATEGORIES.length ? 1 : 0) + (hideListings ? 0 : 1);

  // Keep the latest feed state in a ref so the unmount cleanup can snapshot it.
  const stateRef = useRef({ tab, posts, page, hasMore });
  useEffect(() => { stateRef.current = { tab, posts, page, hasMore }; });
  const scrollTopRef = useRef(0);

  // Follows made from a card or the rail must reach `posts`, or leaving the feed writes
  // the old follow state back into the snapshot.
  useEffect(() => onFollowChange(({ handle, following }) => {
    setPosts((prev) => prev.map((p) => (p.handle === handle ? { ...p, is_following: following } : p)));
  }), []);

  // Apply the restore snapshot, once, before the browser paints. Everything this sets
  // is guarded on there actually BEING a snapshot; with none, the feed just carries on
  // to its normal page-1 fetch.
  //
  // `set-state-in-effect` is disabled deliberately. The rule guards against cascading
  // renders hurting performance — here the single extra render is the entire point: it
  // is what lets the first render match the server (no hydration mismatch) while the
  // restored list still reaches the screen before paint. A layout effect, not a passive
  // one, so it also wins the race against the fetch effect below.
  /* eslint-disable react-hooks/set-state-in-effect */
  useLayoutEffect(() => {
    const s = readFeedSnapshot<ApiPost, Tab>();
    if (s) {
      restoredKeyRef.current = `${s.tab}|0`;
      scrollTopRef.current = s.scrollTop;
      restoreTileHeights(s.tiles);
      // Snapshots from before v9 may carry the retired "explore" tab.
      setTab(TABS.some((t) => t.id === s.tab) ? s.tab : "foryou");
      setPosts(s.posts);
      setPage(s.page);
      setHasMore(s.hasMore);
      setLoading(false);
    }
    setRestoreChecked(true);
  }, []);
  /* eslint-enable react-hooks/set-state-in-effect */

  // The restored list is in the DOM now: put the scroll back before it is painted, so the
  // back slide shows the right spot. The effect below re-applies it if something moves it.
  useLayoutEffect(() => {
    const main = document.querySelector("main");
    if (restoreChecked && main && scrollTopRef.current > 0) main.scrollTop = scrollTopRef.current;
  }, [restoreChecked]);

  // Leaving: save the snapshot. A layout cleanup, because it runs while the tiles are still
  // in the page and before the next screen resets the shared scroller to the top. A plain
  // effect cleanup is too late: with the slide between screens it runs after both.
  useLayoutEffect(() => () => {
    const s = stateRef.current;
    if (!s.posts.length) return;
    writeFeedSnapshot({
      tab: s.tab,
      posts: s.posts.slice(0, MAX_SNAPSHOT_POSTS),
      page: Math.min(s.page, Math.ceil(MAX_SNAPSHOT_POSTS / PAGE_SIZE)),
      hasMore: s.hasMore,
      scrollTop: scrollTopRef.current,
      tiles: measureTiles(),
      ts: Date.now(),
    });
  }, []);

  // Track scroll on the <main> scroll container, and
  // restore the saved scroll position on a snapshot rehydrate (issue #6).
  useEffect(() => {
    const main = document.querySelector("main");
    if (!main) return;
    const ac = new AbortController();
    main.addEventListener("scroll", () => { scrollTopRef.current = main.scrollTop; },
      { passive: true, signal: ac.signal });

    // Restore the saved scroll position. A single frame isn't enough: the
    // <main> scroller is shared with the (short) post page, which clamps its
    // scrollTop to ~0, and the restored list needs a beat to lay out to full
    // height. So re-apply the target for a short window until it sticks, and
    // bail the moment the user scrolls themselves.
    let raf = 0;
    let userScrolled = false;
    if (scrollTopRef.current > 0) {
      const target = scrollTopRef.current;
      const deadline = performance.now() + 600;
      const bail = () => { userScrolled = true; };
      main.addEventListener("wheel", bail, { passive: true, signal: ac.signal });
      main.addEventListener("touchmove", bail, { passive: true, signal: ac.signal });
      const tick = () => {
        if (userScrolled) return;
        if (Math.abs(main.scrollTop - target) > 1) main.scrollTop = target;
        if (performance.now() < deadline && main.scrollTop !== target) {
          raf = requestAnimationFrame(tick);
        }
      };
      raf = requestAnimationFrame(tick);
    }

    return () => {
      if (raf) cancelAnimationFrame(raf);
      ac.abort();
    };
  }, []);

  // Side data loads once, after the first page of posts: listings mixed into the grid,
  // and the suggestion cards' collectors / event / community.
  const [suggested, setSuggested] = useState<SuggestedUser[]>([]);
  const [communities, setCommunities] = useState<ApiCommunity[]>([]);
  // sessionStorage-backed; recs only render after client-side data loads, so no hydration risk.
  const [dismissed, setDismissed] = useState<Partial<Record<RecKind, true>>>(() => readDismissed());
  const [now] = useState(() => Date.now());
  const secondaryReady = useSecondaryReady();
  useEffect(() => {
    if (!secondaryReady) return;
    api.get<{ items: ApiListing[] }>("/listings?limit=4").then((l) => setListings(l?.items ?? [])).catch(console.error);
    api.get<ApiEvent[]>("/events?limit=2").then((e) => setEvents(e ?? [])).catch(() => {});
    api.get<ApiCommunity[]>("/communities?limit=30").then((c) => setCommunities(c ?? [])).catch(() => {});
  }, [secondaryReady]);
  const hideRec = (k: RecKind) => setDismissed((d) => { const n = { ...d, [k]: true as const }; writeDismissed(n); return n; });

  // Posts reload whenever tab/prefs change (server-side). Skip the fetch for
  // the exact combo we rehydrated from a snapshot (the posts are already there);
  // any other combo fetches normally.
  useEffect(() => {
    if (!restoreChecked) return;                  // snapshot hasn't been consulted yet
    const key = `${tab}|${prefsVersion}`;
    if (restoredKeyRef.current === key) { markPrimaryReady(); return; }   // restored — keep those posts
    restoredKeyRef.current = null;                // consumed; future changes refetch
    let cancelled = false;
    setLoading(true);
    setPosts([]);
    setPage(1);
    setHasMore(true);
    const visit = tab === "foryou" ? startFeedVisit() : null;
    api.get<{ items: ApiPost[] }>(buildFeedQuery(tab, 1, readJustPosted(), visit))
      .then((d) => {
        if (cancelled) return;
        clearJustPosted();
        const items = d?.items ?? [];
        if (visit) rememberSeen(items.map((p) => p.id));
        setPosts(items);
        // >= because a pinned post makes page 1 one longer than PAGE_SIZE.
        setHasMore(items.length >= PAGE_SIZE);
      })
      .catch((e) => { if (!cancelled) console.error(e); })
      .finally(() => {
        markPrimaryReady(); // the rail, badges and mixed-in cards may load now (lib/loadOrder)
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [restoreChecked, tab, prefsVersion]);

  // Pull down to refresh: page 1 again, as a new visit, with the old posts kept on screen
  // until the new ones are here.
  const refreshCount = useRef(0);
  const version = usePullRefresh(async () => {
    const visit = tab === "foryou" ? startFeedVisit() : null;
    refreshCount.current++;
    const d = await api.get<{ items: ApiPost[] }>(buildFeedQuery(tab, 1, null, visit));
    if (stateRef.current.tab !== tab) return; // switched tab meanwhile; that load wins
    refreshCount.current++;                   // drops a next page still on its way
    const items = d?.items ?? [];
    if (visit) rememberSeen(items.map((p) => p.id));
    setPosts(items);
    setPage(1);
    setHasMore(items.length >= PAGE_SIZE);
    api.get<{ items: ApiListing[] }>("/listings?limit=4").then((l) => setListings(l?.items ?? [])).catch(() => {});
  });

  // Keep the latest loadMore logic in a ref so the IntersectionObserver effect
  // (set up once) always calls the current closure without re-subscribing.
  const loadMoreRef = useRef<() => void>(() => {});
  loadMoreRef.current = async () => {
    if (loading || loadingMore || !hasMore) return;
    setLoadingMore(true);
    const next = page + 1;
    const at = refreshCount.current;
    try {
      const d = await api.get<{ items: ApiPost[] }>(buildFeedQuery(tab, next, null, tab === "foryou" ? currentFeedVisit() : null));
      if (at !== refreshCount.current) return; // refreshed meanwhile
      const items = d?.items ?? [];
      // A pinned post can recur at its normal rank on a later page.
      setPosts((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        return [...prev, ...items.filter((p) => !seen.has(p.id))];
      });
      setPage(next);
      setHasMore(items.length === PAGE_SIZE);
    } catch (e) {
      console.error(e);
    } finally {
      setLoadingMore(false);
    }
  };

  // Infinite scroll: observe a sentinel near the bottom.
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => { if (entries[0].isIntersecting) loadMoreRef.current(); },
      { rootMargin: "600px" }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [hasMore, loading]);

  // Build the display stream: posts, with listings mixed in every 3rd post unless
  // "Hide marketplace listings" is on. Following = posts only. Events left the stream.
  const stream = useMemo<StreamItem[]>(() => {
    const base: StreamItem[] = [];
    let li = 0;
    const showListings = tab !== "following" && !hideListings;
    for (let i = 0; i < posts.length; i++) {
      base.push({ t: "post", key: `p-${posts[i].id}`, data: posts[i] });
      if (showListings && (i + 1) % 3 === 0 && li < listings.length) {
        base.push({ t: "listing", key: `l-${listings[li].id}`, data: listings[li] });
        li++;
      }
    }
    return base;
  }, [posts, listings, tab, hideListings]);

  // Collectors to follow load only when a card will actually show them: Latest once it
  // has 6 tiles (the first card slot), or Following with fewer than 3 posts.
  const needPeople = !loading && !dismissed.people && (tab === "foryou" ? stream.length >= 6 : tab === "following" && stream.length < 3);
  const uid = user?.id;
  useEffect(() => {
    if (!needPeople || !uid) return;
    let alive = true;
    loadSuggested(uid).then((list) => { if (alive) setSuggested(list); }).catch(() => {});
    return () => { alive = false; };
  }, [needPeople, uid]);

  // Suggestion cards (Latest only): after every 6th tile, each kind once, in this order.
  const interests = user?.interests ?? [];
  const suggestCom = communities.find((c) => !c.is_member && !c.is_founder && c.status !== "pending"
    && (interests.length === 0 || interests.includes(c.category))) ?? null;
  const upcoming = events.find((e) => new Date(e.starts_at).getTime() > now) ?? null;
  const recs: RecKind[] = ([
    suggested.length && !dismissed.people ? "people" : null,
    upcoming && !dismissed.event ? "event" : null,
    suggestCom && !dismissed.community ? "community" : null,
  ] as (RecKind | null)[]).filter((r): r is RecKind => !!r);
  type Segment = { items: StreamItem[] } | { rec: RecKind };
  const segments: Segment[] = [];
  stream.forEach((x, i) => {
    const last = segments[segments.length - 1];
    if (last && "items" in last) last.items.push(x); else segments.push({ items: [x] });
    const slot = Math.floor(i / 6);
    if (tab === "foryou" && (i + 1) % 6 === 0 && slot < recs.length) segments.push({ rec: recs[slot] });
  });

  const nCats = prefCats.length || CATEGORIES.length;

  return (
    <div className="w-full max-w-[680px] min-h-screen border-r border-[var(--slate-200)] bg-[var(--canvas)]">
        <div className="sticky top-0 z-10 bg-[var(--paper)] border-b border-[var(--slate-200)]" style={{ padding: "12px 16px" }}>
          <HomeTabs />
          <div className="flex items-center gap-1.5" style={{ marginTop: 10 }}>
            {TABS.map((t) => {
              const on = tab === t.id;
              return (
                <button
                  key={t.id}
                  onClick={() => setTab(t.id)}
                  aria-pressed={on}
                  className={cn(
                    // v9 FeedView pill(): 34px, 13.5px, ink when selected ("black = selected").
                    "h-[34px] px-3.5 shrink-0 rounded-full text-[13.5px] whitespace-nowrap cursor-pointer border transition-colors duration-[130ms]",
                    on
                      ? "bg-[var(--ink)] border-[var(--ink)] text-white font-bold"
                      : "bg-[var(--paper)] border-[var(--border-strong)] text-[var(--ink-soft)] font-semibold",
                  )}
                >
                  {t.label}
                </button>
              );
            })}
            <span className="flex-1" />
            <button
              onClick={() => setCustomOpen(true)}
              aria-label={`Filter feed${nFilters ? ` · ${nFilters} active` : ""}`}
              className="h-[34px] px-3 max-[359px]:px-2.5 rounded-full flex items-center gap-1.5 shrink-0 cursor-pointer bg-[var(--paper)] border-[1.5px] border-[var(--ink)] text-[var(--ink)] text-[13.5px] font-bold"
            >
              <SlidersHorizontal size={15} strokeWidth={2} />
              <span className="max-[359px]:hidden">Filter</span>
              {nFilters > 0 && (
                <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--stamp-red)] text-white text-[11px] leading-[18px] text-center">{nFilters}</span>
              )}
            </button>
          </div>
        </div>

        {customOpen && (
          <FeedFilterSheet
            user={user}
            onSaved={(u) => { setUser(u); setPrefsVersion((v) => v + 1); }}
            onClose={() => setCustomOpen(false)}
          />
        )}

        <div style={{ paddingTop: 8 }}>
          {loading ? (
            <div style={{ display: "flex", gap: 8, padding: "0 8px" }}>
              {[0, 1].map((c) => (
                <div key={c} style={{ flex: 1, display: "flex", flexDirection: "column", gap: 8 }}>
                  {[0, 1, 2].map((i) => <div key={i} style={{ borderRadius: 12, background: "var(--slate-100)", aspectRatio: (c + i) % 2 ? "3/4" : "4/5" }} />)}
                </div>
              ))}
            </div>
          ) : stream.length === 0 && tab !== "following" ? (
            <div style={{ padding: "52px 24px", textAlign: "center" }}>
              <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 17, color: "var(--ink)" }}>Nothing to show here</div>
              <div style={{ fontSize: 13.5, color: "var(--ink-faint)", marginTop: 5 }}>Check back soon.</div>
            </div>
          ) : (
            segments.map((sg, si) => "rec" in sg
              ? <SuggestionCard key={`r-${sg.rec}`} kind={sg.rec} users={suggested} event={upcoming} community={suggestCom} onHide={() => hideRec(sg.rec)} />
              : <FeedGrid key={`g-${version}-${si}`} items={sg.items} />)
          )}
        </div>

        {/* v9: Following with fewer than 3 posts → suggested collectors to follow. */}
        {!loading && tab === "following" && stream.length < 3 && (
          <div style={{ background: "var(--card-surface)", borderRadius: 16, margin: `${stream.length ? 0 : 6}px 8px 8px`, padding: "14px 14px", boxShadow: "var(--card-shadow)" }}>
            <div style={{ textAlign: "center", padding: "4px 0 12px" }}>
              <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 16, color: "var(--ink)" }}>
                {stream.length ? "That’s everyone you follow" : "Follow collectors to see their posts here"}
              </div>
              <div style={{ fontSize: 12.5, color: "var(--ink-faint)", marginTop: 4 }}>Suggested from your categories</div>
            </div>
            {suggested.length > 0 && <PeopleRow users={suggested} />}
          </div>
        )}

        {/* Infinite-scroll sentinel + loading state */}
        {!loading && hasMore && (
          <div ref={sentinelRef} style={{ minHeight: 1 }}>
            {loadingMore && <div style={{ padding: "16px", textAlign: "center", color: "var(--ink-faint)", fontSize: 12 }}>Loading…</div>}
          </div>
        )}

        {!loading && !hasMore && stream.length > 0 && (
          <div style={{ padding: "24px 16px 40px", textAlign: "center", color: "var(--slate-400)", fontSize: 12, letterSpacing: "0.02em" }}>
            You&rsquo;re all caught up
            {/* v9 FeedView: "· N categories" (dropped "tuned to"), not on Following. */}
            {tab !== "following" ? ` · ${nCats} ${nCats === 1 ? "category" : "categories"}` : ""}
          </div>
        )}
    </div>
  );
}
