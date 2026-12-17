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

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { SlidersHorizontal, Check } from "lucide-react";
import { HomeTabs } from "@/components/HomeTabs";
import { api } from "@/lib/api";
import { useUser, AuthUser } from "@/lib/auth-context";
import { PostCard, SharedListingCard, ListingFeedCard, FeedEventCard, ApiPost, ApiListing, ApiEvent } from "@/components/cards";
import { cn } from "@/lib/utils";
import { ADD_CATEGORIES } from "@/lib/catalog";
import {
  MAX_SNAPSHOT_POSTS, clearJustPosted, readFeedSnapshot, readJustPosted, writeFeedSnapshot,
} from "@/lib/feedSnapshot";
import { onFollowChange } from "@/lib/followSync";
import { markPrimaryReady, useSecondaryReady } from "@/lib/loadOrder";

type StreamItem =
  | { t: "post"; key: string; data: ApiPost }
  | { t: "listing"; key: string; data: ApiListing }
  | { t: "event"; key: string; data: ApiEvent };

const TABS = [
  { id: "foryou", label: "Latest" },
  { id: "hot", label: "Hot" },
  { id: "following", label: "Following" },
] as const;

type Tab = (typeof TABS)[number]["id"];

// v4 order (CATEGORIES in data.jsx): figures → diecast → kits → designer → tcg.
// Shared list — see lib/catalog.ts; one wording per category app-wide (Change Spec §4.2).
const CATEGORIES = ADD_CATEGORIES;

const PAGE_SIZE = 20;

function buildFeedQuery(tab: Tab, page: number, pin?: string | null): string {
  const params = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
  params.set("sort", tab === "foryou" ? "foryou" : tab === "hot" ? "top" : "latest");
  if (tab === "following") params.set("following_only", "true");
  if (pin) params.set("pin", pin);
  return `/feed?${params.toString()}`;
}

function FeedSkeleton() {
  return (
    <div style={{ background: "var(--card-surface)", borderRadius: 20, margin: "0 14px 12px", padding: 18, boxShadow: "var(--card-shadow)" }}>
      <div style={{ display: "flex", gap: 10, marginBottom: 12 }}>
        <div style={{ width: 38, height: 38, borderRadius: "50%", background: "var(--slate-100)" }} />
        <div style={{ flex: 1 }}>
          <div style={{ width: "40%", height: 12, borderRadius: 6, background: "var(--slate-100)", marginBottom: 6 }} />
          <div style={{ width: "60%", height: 10, borderRadius: 6, background: "var(--slate-100)" }} />
        </div>
      </div>
      <div style={{ height: 14, borderRadius: 6, background: "var(--slate-100)", marginBottom: 6 }} />
      <div style={{ height: 14, borderRadius: 6, background: "var(--slate-100)", width: "80%" }} />
    </div>
  );
}

function CheckSquare({ on }: { on: boolean }) {
  return (
    <span
      className={cn(
        "w-6 h-6 rounded-[7px] shrink-0 flex items-center justify-center border-[1.5px] transition-colors",
        on
          ? "bg-[var(--stamp-red)] border-[var(--stamp-red)] text-[var(--paper)]"
          : "border-[var(--border-strong)]"
      )}
    >
      {on && <Check size={15} strokeWidth={3} />}
    </span>
  );
}

function CustomizePopover({
  user,
  onSaved,
  onClose,
}: {
  user: AuthUser | null;
  onSaved: (u: AuthUser) => void;
  onClose: () => void;
}) {
  // Mirror what the server filters on: no saved selection means every category.
  const initialCats = user?.feed_prefs?.categories?.length
    ? user.feed_prefs.categories
    : CATEGORIES.map((c) => c.id);
  const [draftCats, setDraftCats] = useState<string[]>(initialCats);
  // "Remove Listing posts" — checked by default (DF-08)
  const [draftHide, setDraftHide] = useState(user?.feed_prefs?.hide_listings ?? true);
  const [saving, setSaving] = useState(false);

  const allOn = CATEGORIES.every((c) => draftCats.includes(c.id));

  function toggleCat(id: string) {
    setDraftCats((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  async function save() {
    setSaving(true);
    try {
      const feed_prefs = { categories: draftCats, hide_listings: draftHide };
      const updated = await api.patch<AuthUser>("/users/me", { feed_prefs });
      onSaved(updated ?? ({ ...(user as AuthUser), feed_prefs }));
    } catch (e) {
      console.error(e);
    } finally {
      setSaving(false);
      onClose();
    }
  }

  return (
    <>
      <div className="fixed inset-0 z-30" onClick={onClose} />
      {/* v8 FeedView.jsx:104 — pad '18px 18px 16px', fadeIn 140ms entry. The
          keyframes live in v8's index.html, not our globals, so they're scoped here. */}
      <style>{"@keyframes ch-feed-fadein { from { opacity: 0 } to { opacity: 1 } }"}</style>
      <div
        className="absolute left-0 z-40 w-[min(320px,100%)] rounded-[20px] border border-[var(--slate-200)] bg-[var(--paper)] shadow-[var(--shadow-4)] px-[18px] pt-[18px] pb-4"
        style={{ top: "calc(100% + 8px)", animation: "ch-feed-fadein 140ms ease" }}
      >
        <div
          className="font-bold text-[16.5px] text-[var(--ink)]"
          style={{ fontFamily: "var(--font-display)", letterSpacing: "-0.01em" }}
        >
          Customize feed
        </div>
        <div className="text-[12.5px] text-[var(--ink-faint)] mt-0.5 mb-3">
          Pick the categories you want to see.
        </div>

        <div className="flex flex-col gap-0.5">
          {CATEGORIES.map((c) => {
            const on = draftCats.includes(c.id);
            return (
              <button
                key={c.id}
                onClick={() => toggleCat(c.id)}
                /* v8 FeedView.jsx:112-113 — row gap 13, radius 9 */
                className="flex items-center gap-[13px] w-full text-left rounded-[9px] px-1 py-[9px] cursor-pointer hover:bg-[var(--slate-50)] transition-colors"
              >
                <CheckSquare on={on} />
                <span className="text-[15px] font-medium text-[var(--ink)]">{c.label}</span>
              </button>
            );
          })}
        </div>

        <div className="h-px bg-[var(--border)] mx-1 mt-2.5 mb-1" />

        <button
          onClick={() => setDraftHide((h) => !h)}
          className="flex items-center gap-[13px] w-full text-left rounded-[9px] px-1 py-[9px] cursor-pointer hover:bg-[var(--slate-50)] transition-colors"
        >
          <CheckSquare on={draftHide} />
          <span className="flex flex-col gap-px">
            <span className="text-[15px] font-medium text-[var(--ink)]">Remove Listing posts</span>
            <span className="text-[11.5px] text-[var(--ink-faint)]">Hide marketplace listings from your feed</span>
          </span>
        </button>

        {/* v8 FeedView.jsx:144 — footer buttons gap 9 */}
        <div className="flex gap-[9px] mt-3.5">
          <button
            onClick={() => setDraftCats(allOn ? [] : CATEGORIES.map((c) => c.id))}
            className="flex-1 py-[11px] rounded-[11px] border border-[var(--border-strong)] bg-[var(--paper)] text-sm font-semibold text-[var(--ink)] cursor-pointer"
          >
            {allOn ? "Clear all" : "Select all"}
          </button>
          <button
            onClick={save}
            // An empty selection would save as "no filter" and show everything.
            disabled={saving || draftCats.length === 0}
            className="flex-[1.4] py-[11px] rounded-[11px] bg-[var(--stamp-red)] text-white text-sm font-bold hover:bg-[var(--stamp-red-deep)] transition-colors disabled:opacity-60 cursor-pointer"
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </>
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
  // Filter pill count: how many prefs differ from the defaults (every category, listings hidden).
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

  // Track scroll on the <main> scroll container; write a snapshot on leave, and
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
      const s = stateRef.current;
      writeFeedSnapshot({
        tab: s.tab,
        posts: s.posts.slice(0, MAX_SNAPSHOT_POSTS),
        page: Math.min(s.page, Math.ceil(MAX_SNAPSHOT_POSTS / PAGE_SIZE)),
        hasMore: s.hasMore,
        scrollTop: scrollTopRef.current,
        ts: Date.now(),
      });
    };
  }, []);

  // Side cards (listings + events) load once — they're interspersed, not paginated —
  // and only after the first page of posts, so they never compete with it.
  const secondaryReady = useSecondaryReady();
  useEffect(() => {
    if (!secondaryReady) return;
    Promise.all([
      api.get<{ items: ApiListing[] }>("/listings?limit=4"),
      api.get<ApiEvent[]>("/events?limit=2"),
    ])
      .then(([l, e]) => {
        setListings(l?.items ?? []);
        setEvents(e ?? []);
      })
      .catch(console.error);
  }, [secondaryReady]);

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
    api.get<{ items: ApiPost[] }>(buildFeedQuery(tab, 1, readJustPosted()))
      .then((d) => {
        if (cancelled) return;
        clearJustPosted();
        const items = d?.items ?? [];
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

  // Keep the latest loadMore logic in a ref so the IntersectionObserver effect
  // (set up once) always calls the current closure without re-subscribing.
  const loadMoreRef = useRef<() => void>(() => {});
  loadMoreRef.current = async () => {
    if (loading || loadingMore || !hasMore) return;
    setLoadingMore(true);
    const next = page + 1;
    try {
      const d = await api.get<{ items: ApiPost[] }>(buildFeedQuery(tab, next));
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

  // Build the display stream. "Remove Listing posts" applies on For You (DF-08).
  const stream = useMemo<StreamItem[]>(() => {
    const base: StreamItem[] = [];
    let li = 0, ei = 0;
    // v8 FeedView.jsx:56 — Following keeps listing cards (post ∪ listing); only
    // events drop out of the Following stream.
    const showListings = !(tab === "foryou" && hideListings);
    const showEvents = tab !== "following";
    for (let i = 0; i < posts.length; i++) {
      const p = posts[i];
      // Scorred/official posts render as normal posts (same as any user) —
      // the AdminCard "release" format is no longer used in the feed.
      base.push({ t: "post", key: `p-${p.id}`, data: p });
      if (showListings && (i + 1) % 3 === 0 && li < listings.length) {
        base.push({ t: "listing", key: `l-${listings[li].id}`, data: listings[li] });
        li++;
      }
      if (showEvents && i === 4 && ei < events.length) {
        base.push({ t: "event", key: `e-${events[ei].id}`, data: events[ei] });
        ei++;
      }
    }
    return base;
  }, [posts, listings, events, tab, hideListings]);
  let postIdx = 0; // counts posts while rendering the stream (first two get photo priority)

  return (
    <div className="w-full max-w-[680px] min-h-screen border-r border-[var(--slate-200)] bg-[var(--canvas)]">
        <div className="sticky top-0 z-10 bg-[var(--paper)] border-b border-[var(--slate-200)]" style={{ padding: "12px 16px" }}>
          <HomeTabs />
          <div className="relative">
            <div className="flex items-center gap-1.5" style={{ marginTop: 10 }}>
              {TABS.map((t) => {
                const on = tab === t.id;
                return (
                  <button
                    key={t.id}
                    onClick={() => { setTab(t.id); setCustomOpen(false); }}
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
                onClick={() => setCustomOpen((o) => !o)}
                aria-label={`Filter feed${nFilters ? ` · ${nFilters} active` : ""}`}
                aria-expanded={customOpen}
                className="h-[34px] px-3 max-[359px]:px-2.5 rounded-full flex items-center gap-1.5 shrink-0 cursor-pointer bg-[var(--paper)] border-[1.5px] border-[var(--ink)] text-[var(--ink)] text-[13.5px] font-bold"
              >
                <SlidersHorizontal size={15} strokeWidth={2} />
                <span className="max-[359px]:hidden">Filter</span>
                {nFilters > 0 && (
                  <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--stamp-red)] text-white text-[11px] leading-[18px] text-center">{nFilters}</span>
                )}
              </button>
            </div>

            {customOpen && (
              <CustomizePopover
                user={user}
                onSaved={(u) => { setUser(u); setPrefsVersion((v) => v + 1); }}
                onClose={() => setCustomOpen(false)}
              />
            )}
          </div>
        </div>

        <div style={{ paddingTop: 8 }}>
        {loading
          ? Array.from({ length: 5 }).map((_, i) => <FeedSkeleton key={i} />)
          : stream.length === 0
            ? <div style={{ padding: "52px 24px", textAlign: "center" }}>
                <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 17, color: "var(--ink)" }}>
                  {tab === "following" ? "Nothing from your follows yet" : "Nothing to show here"}
                </div>
                <div style={{ fontSize: 13.5, color: "var(--ink-faint)", marginTop: 5 }}>
                  {tab === "following"
                    ? "Posts from people you follow will show here."
                    : "Check back soon."}
                </div>
              </div>
            : stream.map((x) => {
                if (x.t === "post") {
                  // The first two posts' photos are what the screen opens on — fetch them
                  // ahead of everything else; the rest stay lazy.
                  const priority = postIdx++ < 2;
                  // Share-to-Feed "showcase" posts carry ref_listing → the v8
                  // listing-share card; everything else stays a PostCard.
                  return x.data.ref_listing
                    ? <SharedListingCard key={x.key} post={x.data} showFollow />
                    : <PostCard key={x.key} post={x.data} showFollow priority={priority} />;
                }
                if (x.t === "listing") return <ListingFeedCard key={x.key} listing={x.data} />;
                if (x.t === "event") return <FeedEventCard key={x.key} event={x.data} />;
                return null;
              })}
        </div>

        {/* Infinite-scroll sentinel + loading state */}
        {!loading && hasMore && (
          <div ref={sentinelRef}>
            {loadingMore && <FeedSkeleton />}
          </div>
        )}

        {!loading && !hasMore && stream.length > 0 && (
          <div style={{ padding: "24px 16px 40px", textAlign: "center", color: "var(--slate-400)", fontSize: 12, letterSpacing: "0.02em" }}>
            You&rsquo;re all caught up
            {/* v8 FeedView.jsx:180 — For You only; N = the Customize-feed CATEGORY
                selection (feed_prefs), falling back to every category when unset.
                Not user.interests, and the noun is "categories". */}
            {tab === "foryou"
              ? (() => {
                  const n = user?.feed_prefs?.categories?.length || CATEGORIES.length;
                  return ` · tuned to ${n} ${n === 1 ? "category" : "categories"}`;
                })()
              : ""}
          </div>
        )}
    </div>
  );
}
