"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Search, Filter, X, Plus, PlusCircle, Star, Check, Clock } from "lucide-react";
import { api } from "@/lib/api";
import { useUser } from "@/lib/auth-context";
import { ProductPhoto, SectionLabel, Button, SealMark } from "@/components/ui";
import { fireToast, fireXpToast } from "@/components/gamification";
import { ContributeGuidelines } from "@/components/ContributeGuidelines";
import { ADD_CATEGORIES, CAT_SCALES } from "@/lib/catalog";

/**
 * Database tab — the Scorred DB (design_v7 app/ExploreView.jsx, DV7-02 + DV7-07 + DV7-08).
 * Route is `/db`.
 *
 * NAME: v7's handoff renamed this tab Database → "Explore"; the founder reverted it to
 * **Database** on 2026-08-01. Don't re-apply the v7 rename.
 *
 * SCOPE: the search box matches **catalogue items only** — title, brand, SKU. DV7-06 briefly
 * made it global (scope chips across Posts / People / Communities / Events); that was
 * reverted (Change Spec §3), so there is no `/search` call here any more. Global search is
 * its own screen at `/search`, reached from the header.
 *
 * Layout (Change Spec §3.1) — ONE row of three controls:
 *   [ 🔍 search field …………………………… ⚙ ] [ ＋ Add item ]
 * The filter trigger lives INSIDE the field at its right edge (icon only, no divider, no
 * container of its own) so the field reads as a single object; it carries the active-filter
 * count inline when filters are on. The field may shrink; Add item may not — that pairing is
 * what keeps all three visible at the 390px baseline without wrapping or clipping. The item
 * count sits BELOW the row, and the old full-width "Add item" footer button is gone.
 *
 * Web deviations from v7 (deliberate):
 *  - Star = wishlist, not Bookmark. The web icon law (2026-07-11) reserves Bookmark for
 *    saving CONTENT; v7's prototype uses a bookmark glyph here. Star keeps /db, /db/[sku]
 *    and the profile grid consistent. RE-CONFIRMED by the founder on 2026-08-04 when the
 *    QA list flagged the glyph — there is ONE control on a tile and it is the wishlist;
 *    catalogue entries have no separate "save".
 *  - No star-rating row: ratings were removed app-wide in the 2026-07-18 QA pass.
 *  - 3-up grid from `sm` (the web column is 680px, not a 390px phone).
 *
 * QA 2026-08-04 (§8–§13) — brought back in line with v7's ExploreView:
 *  - Filter trigger is the FUNNEL (`Filter`), matching Market. Sliders is reserved for
 *    the Home feed's "customise" control; using it for both read as two names for one
 *    thing on adjacent tabs.
 *  - Add item is a SOLID stamp-red button (was a soft outline), and the tile's add
 *    overlay is `plusCircle` at 32px, both per v7.
 *  - Tiles drop the "N own · N want" line — it's detail-page data, and it made the card
 *    read as a stat block. The Scorred seal moves to the photo's BOTTOM-RIGHT corner and
 *    marks entries the team has VERIFIED (`is_verified`); everything else shows the
 *    pending clock. See DECISIONS 2026-08-05 for the is_official+is_approved collapse.
 */

interface DbItem {
  sku: string;
  title: string;
  brand: string;
  category: string;
  scale: string | null;
  year: string | null;
  thumbnail_url: string | null;
  est_retail_price: number;
  pending: boolean;
  /** Verified by an admin → "Scorred Verified"; otherwise pending verification. */
  is_verified: boolean;
  owners_count: number;
  wishlists_count: number;
  viewer_status: string | null;
}

type SortId = "owned" | "wishlisted" | "newest";
const SORTS: { id: SortId; label: string }[] = [
  { id: "owned", label: "Most owned" },
  { id: "wishlisted", label: "Most wishlisted" },
  { id: "newest", label: "Newest" },
];
// QA #15 — default to latest-added: "most owned" produced huge zero-owner ties
// that read as random ordering on a young catalogue.
const DEFAULT_SORT: SortId = "newest";

// Change Spec §3.2 — 8 up front, +8 per tap. Server-side paging, so "show more" is one
// request for one page rather than a slice of an oversized payload.
const PAGE_SIZE = 8;
const OWNS = (s: string | null) => s === "owned" || s === "preorder";

// DV8 — the placeholder tone is a stable hash of the SKU over v8's photo tones, no longer
// keyed off verification state (a photo tone is not a trust signal).
const TILE_TONES = ["ink", "red", "teal", "gold", "plum", "forest"] as const;
const toneOf = (sku: string) => {
  let h = 0;
  for (let i = 0; i < sku.length; i++) h = (h * 31 + sku.charCodeAt(i)) >>> 0;
  return TILE_TONES[h % TILE_TONES.length];
};

/** Sort scales the way a collector reads them: 1/6 before 1/12 before 1/144, text last. */
const scaleRank = (s: string) => {
  const m = /^1\s*\/\s*(\d+)$/.exec(s.trim());
  return m ? Number(m[1]) : Number.POSITIVE_INFINITY;
};
const sortScales = (xs: string[]) =>
  [...new Set(xs)].sort((a, b) => scaleRank(a) - scaleRank(b) || a.localeCompare(b));

/* DV8 §3#16 — v8's WINNING FilterChip definition (Rewards.jsx:564-578, the one the
   prototype's load order resolves to): r999, pad '7px 14px', fw600; idle = paper bg,
   ink-mute text, plain --border. Active stays solid ink. */
function FilterChip({ active, onClick, children }: { active?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} style={{
      padding: "7px 14px", borderRadius: 999, cursor: "pointer", transition: "all 120ms",
      border: `1px solid ${active ? "var(--ink)" : "var(--border)"}`,
      background: active ? "var(--ink)" : "var(--paper)", color: active ? "var(--paper)" : "var(--ink-mute)",
      fontFamily: "var(--font-body)", fontWeight: 600, fontSize: 12.5, whiteSpace: "nowrap", lineHeight: 1.2,
    }}>
      {children}
    </button>
  );
}

/**
 * Category chip for the filter sheet (Change Spec §4.1). A TICK chip, not a radio row:
 * the check mark is what tells you at a glance that several can be on at once. There is
 * deliberately no "All categories" option — an empty selection already means unrestricted,
 * and an explicit "all" alongside real ticks reads like a sixth category.
 */
function TickChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      /* DV8 §3#17 — v8 ExploreView.jsx:187-195 verbatim: h32, pad '0 12px', r9, 12.5/600;
         ACTIVE is the SOFT red tint (stamp-red-soft bg + stamp-red text + red border),
         not a solid fill — the solid version shouted over the sort chips beside it. */
      style={{
        display: "inline-flex", alignItems: "center", gap: 5, height: 32, padding: "0 12px",
        borderRadius: 9, cursor: "pointer", transition: "all 120ms",
        border: `1px solid ${active ? "var(--stamp-red)" : "var(--border-strong)"}`,
        background: active ? "var(--stamp-red-soft)" : "var(--paper-soft)",
        color: active ? "var(--stamp-red-ink)" : "var(--ink-mute)",
        fontFamily: "var(--font-body)", fontWeight: 600, fontSize: 12.5,
        whiteSpace: "nowrap", lineHeight: 1.2,
      }}
    >
      {active && <Check size={12} strokeWidth={3.4} />}
      {children}
    </button>
  );
}

// useSearchParams needs a Suspense boundary for prerender (same wrapper as /add/catalogue).
export default function DatabasePage() {
  return (
    <Suspense fallback={null}>
      <DatabasePageInner />
    </Suspense>
  );
}

function DatabasePageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, loading: userLoading } = useUser();

  // applied filters. `cats` is a LIST — category is multi-select (DV7-08).
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [cats, setCats] = useState<string[]>([]);
  const [scale, setScale] = useState("");
  const [sort, setSort] = useState<SortId>(DEFAULT_SORT);

  // DV8 §3#1 (v8 ExploreView.jsx:31-39,67) — the category filter is pre-seeded from
  // your interests, which is right for BROWSING but wrong for SEARCH: typing the title
  // of an item you can see in the database returned "No items match that search."
  // whenever it sat outside your interests. `filtersTouched` flips once (and only
  // once) the user Applies the filter sheet themselves; until then an active text
  // query spans the whole catalogue, and the seeded-category browse returns the
  // moment the query clears.
  const [filtersTouched, setFiltersTouched] = useState(false);

  // filter panel (draft until Apply, like v7)
  const [sheetOpen, setSheetOpen] = useState(false);
  const [dCats, setDCats] = useState<string[]>([]);
  const [dScale, setDScale] = useState("");
  const [dSort, setDSort] = useState<SortId>(DEFAULT_SORT);
  const [dbScales, setDbScales] = useState<string[]>([]);
  const panelRef = useRef<HTMLDivElement>(null);

  const [items, setItems] = useState<DbItem[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loadingMore, setLoadingMore] = useState(false);
  const [guidelines, setGuidelines] = useState(false);
  const deb = useRef<ReturnType<typeof setTimeout> | null>(null);

  // v8 Sep-20 — the mobile AppBar's red "+" lands here as /db?add=1 (the AppBar is
  // global chrome, so it can't open this page's modal directly). Open the SAME
  // guidelines gate the in-page button uses. Seeded during render on the flag's
  // false→true edge (the "adjusting state when a prop changes" pattern, like the
  // interest seeding below) — edge-triggered so a second "+" tap after Cancel
  // re-opens it; the effect below then strips the query so refresh doesn't.
  const addFlag = searchParams.get("add") === "1";
  const [prevAddFlag, setPrevAddFlag] = useState(false);
  if (addFlag !== prevAddFlag) {
    setPrevAddFlag(addFlag);
    if (addFlag) setGuidelines(true);
  }
  useEffect(() => {
    if (addFlag) router.replace("/db", { scroll: false });
  }, [addFlag, router]);

  // Change Spec §4.3 — the sheet opens with the categories you picked at sign-up already
  // ticked, live AND drafted. A collector who signed up for Diecast shouldn't have to
  // filter to Diecast on every visit.
  //
  // Seeded exactly once, and DURING RENDER rather than in an effect: `user` arrives async,
  // so an effect would paint (and fetch) the unfiltered grid first and then immediately
  // refetch the filtered one. This is React's "adjusting state when a prop changes"
  // pattern — the guarded setState re-renders before anything commits, so no request is
  // wasted. After the seed the user's own selection owns this state, including a
  // deliberately empty one — which is why the guard is a flag, not `cats.length === 0`.
  // Clear still empties the selection; it does NOT restore these.
  const [seeded, setSeeded] = useState(false);
  if (!seeded && !userLoading) {
    setSeeded(true);
    const known = new Set<string>(ADD_CATEGORIES.map((c) => c.id));
    const picks = (user?.interests ?? []).filter((c) => known.has(c));
    if (picks.length) { setCats(picks); setDCats(picks); }
  }

  // Debounce the search box so typing doesn't fire a request per keystroke.
  useEffect(() => {
    if (deb.current) clearTimeout(deb.current);
    deb.current = setTimeout(() => setDebouncedQ(q.trim()), 280);
    return () => { if (deb.current) clearTimeout(deb.current); };
  }, [q]);

  // `cats` joins with commas — the backend ORs them (DV7-08). While a text query is
  // live and the filters are still the untouched sign-up seed, category is NOT sent —
  // search spans the whole catalogue (v8 :39 `filtersTouched || !searchingNow`).
  const catKey = cats.join(",");
  const searchCatKey = debouncedQ && !filtersTouched ? "" : catKey;
  const query = useCallback((p: number) => {
    const s = new URLSearchParams({ sort, page: String(p), limit: String(PAGE_SIZE) });
    if (debouncedQ) s.set("q", debouncedQ);
    if (searchCatKey) s.set("category", searchCatKey);
    if (scale) s.set("scale", scale);
    return s.toString();
  }, [debouncedQ, searchCatKey, scale, sort]);

  // First page — refetches whenever the query or a filter changes, which is also what
  // resets the page size back to 8 (Change Spec §3.2): paging deep and then filtering must
  // not drop you into the middle of a different list.
  useEffect(() => {
    let alive = true;
    api.get<{ items: DbItem[]; total: number }>(`/catalogue/browse?${query(1)}`)
      .then((d) => { if (alive) { setItems(d.items); setTotal(d.total); setPage(1); } })
      .catch(() => { if (alive) { setItems([]); setTotal(0); setPage(1); } });
    return () => { alive = false; };
  }, [query]);

  // ── Scale options follow the drafted categories (Change Spec §4.4) ──
  // Designer toys and TCG have no scale at all (CAT_SCALES[cat] === null) — hide the block
  // only when EVERY picked category is scaleless, since a mixed selection still has scales.
  const dCatKey = dCats.join(",");
  const scaleless = dCats.length > 0 && dCats.every((k) => CAT_SCALES[k] === null);
  useEffect(() => {
    if (scaleless) return;
    let alive = true;
    api.get<{ scales: string[] }>(`/catalogue/scales${dCatKey ? `?category=${encodeURIComponent(dCatKey)}` : ""}`)
      .then((d) => { if (alive) setDbScales(d.scales); })
      .catch(() => { if (alive) setDbScales([]); });
    return () => { alive = false; };
  }, [dCatKey, scaleless]);

  // Exactly ONE category → that category's own scale vocabulary (1/6·1/12 for figures,
  // 1/64·1/18 for diecast — the two lists barely overlap, so offering both is noise).
  // Zero or several → the union of what's actually in the filtered set, which is what the
  // backend's /scales returns. Even in the single-category case we union in the DB's own
  // values, so a seeded scale outside the canonical list stays filterable.
  const scaleOptions = useMemo(() => {
    if (scaleless) return [];
    if (dCats.length === 1) return sortScales([...(CAT_SCALES[dCats[0]] ?? []), ...dbScales]);
    return sortScales(dbScales);
  }, [scaleless, dCats, dbScales]);

  // DV8 — the Apply button reads "Show N items" (v8 ExploreView.jsx:210). When the draft
  // equals the applied filters the grid's own total is already the answer; otherwise ONE
  // debounced limit=1 browse request fetches the draft's total.
  const draftMatchesApplied =
    dScale === scale && dCats.length === cats.length && dCats.every((c) => cats.includes(c));
  const [sheetCount, setSheetCount] = useState<number | null>(null);
  useEffect(() => {
    if (!sheetOpen || draftMatchesApplied) return;
    const t = setTimeout(() => {
      const s = new URLSearchParams({ sort: dSort, page: "1", limit: "1" });
      if (debouncedQ) s.set("q", debouncedQ);
      if (dCats.length) s.set("category", dCats.join(","));
      if (dScale) s.set("scale", dScale);
      api.get<{ items: DbItem[]; total: number }>(`/catalogue/browse?${s.toString()}`)
        .then((d) => setSheetCount(d.total))
        .catch(() => setSheetCount(null));
    }, 250);
    return () => clearTimeout(t);
  }, [sheetOpen, draftMatchesApplied, dCats, dScale, dSort, debouncedQ]);

  // Close the filter panel on an outside click / Escape (it's an anchored dropdown now,
  // not a modal sheet, so there's no backdrop to catch the click).
  useEffect(() => {
    if (!sheetOpen) return;
    const onDown = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) setSheetOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setSheetOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [sheetOpen]);

  async function showMore() {
    if (loadingMore || !items) return;
    setLoadingMore(true);
    try {
      const d = await api.get<{ items: DbItem[]; total: number }>(`/catalogue/browse?${query(page + 1)}`);
      setItems((prev) => [...(prev ?? []), ...d.items]);
      setTotal(d.total);
      setPage((p) => p + 1);
    } catch {
      /* keep what we have */
    } finally {
      setLoadingMore(false);
    }
  }

  // Wishlist toggle — mirrors the entry page: the server flips a status="wishlist" Item,
  // and refuses (400) once the SKU is already on your shelf. The tile used to hide the star
  // behind a tick for that case; the star is always drawn now (founder QA 2026-08-09), so
  // the rule is enforced here instead — otherwise an owned item optimistically flips, 400s,
  // reverts, and blames the user with "Couldn't update your wishlist".
  async function toggleWishlist(it: DbItem) {
    if (OWNS(it.viewer_status)) {
      fireToast("Already in your collection");
      return;
    }
    const on = it.viewer_status === "wishlist";
    setItems((prev) => prev?.map((x) => x.sku === it.sku
      ? { ...x, viewer_status: on ? null : "wishlist", wishlists_count: Math.max(0, x.wishlists_count + (on ? -1 : 1)) }
      : x) ?? prev);
    try {
      const res = await api.post<{ wishlisted: boolean }>(`/catalogue/${encodeURIComponent(it.sku)}/wishlist`);
      fireToast(res.wishlisted ? "Added to your wishlist" : "Removed from your wishlist");
    } catch {
      setItems((prev) => prev?.map((x) => x.sku === it.sku
        ? { ...x, viewer_status: on ? "wishlist" : null, wishlists_count: Math.max(0, x.wishlists_count + (on ? 1 : -1)) }
        : x) ?? prev);
      fireToast("Couldn't update your wishlist");
    }
  }

  // DV8-02 quick-add — the tile's "+" adds INSTANTLY (POST {sku, quick:true}), no form,
  // no navigation, so several items can be added in a row. The toast teaches the reward
  // at the moment it's earned; a second, staggered toast sells the finish-later flow.
  // A wishlist row silently converts server-side; an owned copy 409s ("Already in your
  // collection"), which is also pre-empted client-side for tiles we know are owned.
  // The /db/[sku] entry page CTA quick-adds the same way (v8 ItemDetail :63-89, founder
  // 2026-09-06); pre-order tracking starts from Create → Add item.
  async function quickAdd(it: DbItem) {
    if (OWNS(it.viewer_status)) {
      // v8 ExploreView :119 — once owned the check OPENS the item instead of
      // offering to add it again (/db/{sku} hands off to your copy's page).
      router.push(`/db/${encodeURIComponent(it.sku)}`);
      return;
    }
    const prev = it.viewer_status;
    // Optimistic flip to owned (wishlist converts, so the star clears too).
    setItems((p) => p?.map((x) => x.sku === it.sku
      ? { ...x, viewer_status: "owned", owners_count: x.owners_count + 1 }
      : x) ?? p);
    try {
      const res = await api.post<{ id: string; add_xp?: number; complete_xp?: number }>(
        "/items", { sku: it.sku, quick: true, status: "owned" },
      );
      if (res.add_xp && res.add_xp > 0) fireXpToast(res.add_xp, "Added to collection");
      else fireToast("Added to collection");
      // Quick adds land without condition & price — teach the +20 XP finish, staggered
      // so the two toasts don't overlap (they share the same fixed slot).
      if (!(res.complete_xp && res.complete_xp > 0)) {
        setTimeout(() => fireToast("+20 XP when you add condition & price"), 2500);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      if (msg === "Already in your collection") {
        // 409 — an owned copy already exists, so the optimistic "owned" state is the truth.
        fireToast("Already in your collection");
      } else {
        setItems((p) => p?.map((x) => x.sku === it.sku
          ? { ...x, viewer_status: prev, owners_count: Math.max(0, x.owners_count - 1) }
          : x) ?? p);
        fireToast("Couldn't add to your collection");
      }
    }
  }

  // Change Spec §4.5 — one per picked category, plus one each for a non-default scale and
  // sort. `filtersOn` (trigger accent + inline count) additionally requires the user to
  // have TOUCHED the sheet (DV8 §3#1): the sign-up seed is a default lens, not an applied
  // filter, and while it's untouched a live search ignores it — so a red icon would lie.
  const activeFilters = cats.length + (scale ? 1 : 0) + (sort !== DEFAULT_SORT ? 1 : 0);
  const anyApplied = activeFilters > 0; // seeded OR user-set — drives the Clear-filters link
  const filtersOn = filtersTouched && anyApplied;
  const draftDirty = dCats.length > 0 || !!dScale || dSort !== DEFAULT_SORT;
  const openSheet = () => { setDCats(cats); setDScale(scale); setDSort(sort); setSheetCount(null); setSheetOpen(true); };
  const applySheet = () => { setCats(dCats); setScale(dScale); setSort(dSort); setFiltersTouched(true); setSheetOpen(false); };
  // Clear empties the selection outright — it does NOT restore the sign-up defaults, which
  // would make "unrestricted" unreachable for anyone who picked interests (§4.3).
  // It resets the DRAFT only; Apply commits, so it never silently changes the grid.
  const clearSheet = () => { setDCats([]); setDScale(""); setDSort(DEFAULT_SORT); };
  // Any category change resets scale to "all": scale vocabularies differ per category, so
  // a stale scale would silently zero the results (§4.4).
  const toggleDraftCat = (id: string) => {
    setDCats((cs) => (cs.includes(id) ? cs.filter((x) => x !== id) : [...cs, id]));
    setDScale("");
  };

  const shown = items?.length ?? 0;
  const hasMore = !!items && shown < total;
  // "how many more will be shown", not "how many are left" (§3.2) — the last page is short.
  const nextBatch = Math.min(PAGE_SIZE, total - shown);

  return (
    <div className="w-full max-w-[680px] flex flex-col">
      {/* ── Search row: field (with the filter trigger inside it) + Add item ── */}
      <div ref={panelRef} className="sticky top-0 z-20 bg-[var(--paper)] border-b border-[var(--border)]" style={{ padding: "10px 20px", position: "sticky" }}>
        <div className="hidden lg:block" style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 21, letterSpacing: "-0.03em", marginBottom: 10 }}>
          Database
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, position: "relative" }}>
          {/* The field must be allowed to SHRINK (flex:1 + minWidth:0) — without minWidth:0
              its content sets a floor and Add item clips off the right at 390px. */}
          {/* DV8 §3#5 — v8 field metrics (ExploreView.jsx:74-77): gap 9, pad '0 14px',
              icon 18, "Search items…". The clear-X is a kept web affordance. */}
          <div style={{ flex: "1 1 auto", minWidth: 0, display: "flex", alignItems: "center", gap: 9, height: 44, padding: "0 14px", borderRadius: 12, border: "1px solid var(--border-strong)", background: "var(--paper-soft)" }}>
            <Search size={18} style={{ color: "var(--ink-faint)", flexShrink: 0 }} />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search items…"
              aria-label="Search the database"
              style={{ flex: 1, minWidth: 0, border: "none", background: "transparent", outline: "none", fontFamily: "var(--font-body)", fontSize: 14.5, color: "var(--ink)" }}
            />
            {q && (
              <button onClick={() => setQ("")} aria-label="Clear search" style={{ background: "none", border: "none", padding: 2, cursor: "pointer", color: "var(--ink-ghost)", display: "flex", flexShrink: 0 }}>
                <X size={15} strokeWidth={2} />
              </button>
            )}
            {/* Filter trigger — INSIDE the field, at its right edge (§3.1). Icon only: no
                divider, no border, no background of its own, so the field stays one object.
                DV8 §3#6 — idle ink-faint, stamp-red ONLY when filters are actively applied
                (a merely-open sheet stays neutral), stroke 2 in both states, aria
                `Filters · N active` (v8 :78-84). marginRight -8 cancels the hit-box padding
                against the field's 14px inset — v8's own negative-margin trick (:79). */}
            <button
              type="button"
              onClick={() => (sheetOpen ? setSheetOpen(false) : openSheet())}
              aria-label={filtersOn ? `Filters · ${activeFilters} active` : "Filters"}
              aria-expanded={sheetOpen}
              style={{
                display: "flex", alignItems: "center", gap: 4, flexShrink: 0,
                height: 32, padding: "0 8px", marginRight: -8, borderRadius: 9, cursor: "pointer",
                border: "none", background: "transparent",
                color: filtersOn ? "var(--stamp-red-ink)" : "var(--ink-faint)",
              }}
            >
              <Filter size={18} strokeWidth={2} />
              {filtersOn && (
                <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, fontWeight: 700, lineHeight: 1 }}>
                  {activeFilters}
                </span>
              )}
            </button>
          </div>

          {/* Add item — DESKTOP ONLY now (v8 Sep-20 removed it from the search row:
              on mobile the AppBar's red "+" is the add entry, and two adds in one
              viewport double-prompted). WEB ADAPTATION: the AppBar is lg:hidden, so
              on desktop this stays or /db has no contribute affordance at all.
              LABELLED (§3.1) — the old icon-only plus wasn't understandable as
              "contribute to the shared catalogue". Never shrinks, never wraps. */}
          <button
            type="button"
            onClick={() => setGuidelines(true)}
            className="hidden lg:flex"
            style={{
              alignItems: "center", gap: 5, flexShrink: 0, whiteSpace: "nowrap",
              height: 44, padding: "0 13px", borderRadius: 12, cursor: "pointer",
              border: "none", background: "var(--stamp-red)", color: "#fff",
              fontFamily: "var(--font-body)", fontWeight: 700, fontSize: 13, letterSpacing: "-0.01em",
            }}
          >
            <Plus size={15} strokeWidth={2.4} />Add item
          </button>

          {/* ── Filters — an anchored dropdown directly beneath the search row (DV7-08).
              Was a bottom sheet pinned to the viewport floor, which read as unrelated to the
              control that opened it and buried Apply off-screen (founder QA 2026-08-01). */}
          {sheetOpen && (
            <div
              role="dialog"
              aria-label="Filters"
              style={{
                position: "absolute", top: "calc(100% + 8px)", left: 0, right: 0, zIndex: 30,
                background: "var(--paper)", border: "1px solid var(--border-strong)", borderRadius: 16,
                boxShadow: "var(--shadow-4)", padding: "14px 16px 16px",
                maxHeight: "min(70vh, 560px)", overflowY: "auto",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
                <span style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 16 }}>Filters</span>
                {/* Disabled when there's nothing to clear — previously it looked live but was a
                    no-op at defaults, which read as "Clear is broken". */}
                <button
                  type="button"
                  onClick={clearSheet}
                  disabled={!draftDirty}
                  style={{
                    border: "1px solid var(--border-strong)", borderRadius: 8, padding: "5px 11px",
                    background: "var(--paper-soft)",
                    cursor: draftDirty ? "pointer" : "not-allowed", opacity: draftDirty ? 1 : 0.45,
                    color: draftDirty ? "var(--stamp-red-ink)" : "var(--ink-faint)",
                    fontFamily: "var(--font-body)", fontWeight: 600, fontSize: 12.5,
                  }}
                >
                  Clear
                </button>
              </div>

              <SectionLabel>Sort by</SectionLabel>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 9 }}>
                {SORTS.map((s) => (
                  <FilterChip key={s.id} active={dSort === s.id} onClick={() => setDSort(s.id)}>{s.label}</FilterChip>
                ))}
              </div>

              {/* DV8 §3#17 — bare "Category" label, no "N selected / all categories"
                  annotation (v8 :182 has none — the ticks already say it); sections
                  sit at marginTop 20, Apply at 22 (v8 :182/:201/:210). */}
              <div style={{ marginTop: 20 }}><SectionLabel>Category</SectionLabel></div>
              <div style={{ display: "flex", gap: 7, flexWrap: "wrap", marginTop: 9 }}>
                {ADD_CATEGORIES.map((cg) => (
                  <TickChip key={cg.id} active={dCats.includes(cg.id)} onClick={() => toggleDraftCat(cg.id)}>
                    {cg.label}
                  </TickChip>
                ))}
              </div>

              {scaleOptions.length > 0 && (
                <>
                  <div style={{ marginTop: 20 }}><SectionLabel>Scale</SectionLabel></div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 9 }}>
                    <FilterChip active={!dScale} onClick={() => setDScale("")}>All scales</FilterChip>
                    {scaleOptions.map((s) => (
                      <FilterChip key={s} active={dScale === s} onClick={() => setDScale(s)}>{s}</FilterChip>
                    ))}
                  </div>
                </>
              )}

              <Button variant="dark" size="block" style={{ marginTop: 22 }} onClick={applySheet}>
                Show {(draftMatchesApplied ? total : sheetCount ?? total).toLocaleString("en-IN")} items
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* ── The catalogue grid ── */}
      <div style={{ padding: "12px 20px 28px" }}>
        {/* item count — below the search row (§3.1) */}
        <div style={{ fontSize: 12, color: "var(--ink-faint)", marginBottom: 10 }}>
          {items === null ? "Loading…" : `${total.toLocaleString("en-IN")} item${total === 1 ? "" : "s"}`}
          {/* Keyed to anyApplied, not filtersOn — the seeded-interest browse IS filtered
              even before the sheet is touched, and must stay clearable. */}
          {anyApplied && items !== null && (
            <button onClick={() => { setCats([]); setScale(""); setSort(DEFAULT_SORT); }} style={{ marginLeft: 8, background: "none", border: "none", padding: 0, cursor: "pointer", color: "var(--stamp-red-ink)", fontFamily: "var(--font-body)", fontWeight: 600, fontSize: 12 }}>
              Clear filters
            </button>
          )}
        </div>

        {items === null ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-[10px]">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="aspect-square rounded-2xl bg-[var(--bone-deep)] animate-pulse" />
            ))}
          </div>
        ) : items.length === 0 ? (
          /* DV8 §3#8 — v8 empty-state padding '28px 24px 32px' (ExploreView.jsx:99) */
          <div style={{ padding: "28px 24px 32px", textAlign: "center" }}>
            <div style={{ fontSize: 13.5, color: "var(--ink-faint)" }}>
              {debouncedQ ? "No items match that search." : "No entries match these filters."}
            </div>
          </div>
        ) : (
          /* DV8 §3#9 — v8 grid gap 10 (ExploreView.jsx:102); 3-up from `sm` stays. */
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-[10px]">
            {items.map((it) => (
              <DbTile key={it.sku} item={it} onWishlist={() => toggleWishlist(it)} onQuickAdd={() => quickAdd(it)} />
            ))}
          </div>
        )}

        {/* §3.2 — full-width "Show N more"; disappears once everything is on screen. */}
        {hasMore && (
          <button
            type="button"
            onClick={showMore}
            disabled={loadingMore}
            style={{
              /* DV8 — v8 pagination metrics: h44 r12, 13.5/600 (ExploreView.jsx:144-149). */
              width: "100%", marginTop: 14, height: 44, borderRadius: 12, cursor: loadingMore ? "wait" : "pointer",
              border: "1px solid var(--border-strong)", background: "var(--paper-soft)", color: "var(--ink)",
              fontFamily: "var(--font-body)", fontWeight: 600, fontSize: 13.5,
            }}
          >
            {loadingMore ? "Loading…" : `Show ${nextBatch} more`}
          </button>
        )}

        {/* §3.3 — "Can't find it?" — the LAST thing in the list, after the pagination
            button. Dashed border so it never reads as another result tile. Third and final
            entry point into the add-to-database flow (search row · here · profile). */}
        {items !== null && (
          /* DV8 — v8's dashed card verbatim (ExploreView.jsx:153-163): r14, paper-soft,
             14.5 display title, 12.5 sub, h38 r10 button. */
          <div
            style={{
              marginTop: 20, padding: "16px 16px 15px", borderRadius: 14, textAlign: "center",
              border: "1px dashed var(--border-strong)", background: "var(--paper-soft)",
            }}
          >
            <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 14.5, letterSpacing: "-0.01em", color: "var(--ink)" }}>
              Can&rsquo;t find what you&rsquo;re looking for?
            </div>
            <div style={{ fontSize: 12.5, color: "var(--ink-faint)", marginTop: 4, lineHeight: 1.45 }}>
              Add it to the database and earn XP once it&rsquo;s reviewed.
            </div>
            <button
              type="button"
              onClick={() => setGuidelines(true)}
              style={{
                display: "inline-flex", alignItems: "center", gap: 6, marginTop: 12,
                height: 38, padding: "0 16px", borderRadius: 10, cursor: "pointer", border: "none",
                background: "var(--stamp-red)", color: "#fff",
                fontFamily: "var(--font-body)", fontWeight: 700, fontSize: 13, letterSpacing: "-0.01em",
              }}
            >
              <Plus size={15} strokeWidth={2.4} />Add an item
            </button>
          </div>
        )}
      </div>

      {guidelines && (
        <ContributeGuidelines
          onCancel={() => setGuidelines(false)}
          onAccept={() => router.push("/add/database")}
        />
      )}
    </div>
  );
}

/* ── Grid tile — full-bleed photo with wishlist + add overlays (v7 ExploreView) ── */
function DbTile({ item, onWishlist, onQuickAdd }: { item: DbItem; onWishlist: () => void; onQuickAdd: () => void }) {
  const owned = OWNS(item.viewer_status);
  const wishlisted = item.viewer_status === "wishlist";

  return (
    <div style={{ background: "var(--paper-soft)", border: "1px solid var(--border)", borderRadius: 16, overflow: "hidden", display: "flex", flexDirection: "column" }}>
      <div style={{ position: "relative" }}>
        <Link href={`/db/${encodeURIComponent(item.sku)}`} aria-label={item.title} style={{ display: "block" }}>
          {/* DV8 §3#10 — no mono label on grid tiles (v8 ExploreView.jsx:107); v8
              reserves "catalogue reference" for the detail page's hero photo. */}
          <ProductPhoto tone={toneOf(item.sku)} src={item.thumbnail_url} ratio="1/1" rounded={0} />
        </Link>

        {/* ── Overlay column, RIGHT edge — exactly as design_v7 has it ─────────────
            v7's ExploreView keeps all three marks on ONE axis: star top-right, add
            bottom-right (same x), and the review seal at the right end of the caption
            row. Ours had drifted to three different corners at three different sizes
            (star top-right 28 / add bottom-LEFT 32 / seal bottom-right 26) — that scatter
            is the misalignment founder QA called out on 2026-08-09. Fixed by matching the
            prototype rather than inventing: one right-hand column, v7's sizes (star 30,
            add 32), nothing on the photo's left edge.

            Star = wishlist (web icon law — v7 draws a bookmark here, the web does not).
            TWO STATES ONLY, exactly as v7 draws it (founder QA 2026-08-09): the chip's
            white background never changes — only the STAR turns stamp-red and fills when
            the item is on your wishlist. There is deliberately NO third "you own this"
            tick: it swapped the glyph mid-grid and made the column read as two different
            controls. Owned items keep the plain star and are handled in `toggleWishlist`,
            which explains itself rather than firing a request the API rejects. */}
        <button
          type="button"
          onClick={onWishlist}
          aria-label={wishlisted ? "Remove from wishlist" : "Add to wishlist"}
          title={owned ? "Already in your collection" : wishlisted ? "Remove from your wishlist" : "Add to your wishlist"}
          style={{
            position: "absolute", top: 8, right: 8, width: 30, height: 30, borderRadius: 999, border: "none", cursor: "pointer",
            background: "rgba(255,255,255,0.92)", backdropFilter: "blur(2px)",
            display: "flex", alignItems: "center", justifyContent: "center", boxShadow: "0 1px 4px rgba(0,0,0,0.18)",
          }}
        >
          <Star
            size={16}
            fill={wishlisted ? "var(--stamp-red)" : "none"}
            strokeWidth={1.9}
            style={{ color: wishlisted ? "var(--stamp-red-ink)" : "var(--ink-mute)" }}
          />
        </button>

        {/* Add a copy — INSTANT quick-add (DV8-02, v8 "Quick-add + finish-later"): one
            tap POSTs {sku, quick:true} and flips the tile, so a shelf of items can be
            added in a row without ever leaving the grid. The full form is no longer
            behind this button; the pre-order path lives on the /db/[sku] entry page CTA.
            `plusCircle` at 32px per v7 (ExploreView.jsx:106); the icon flips to a check
            once you own a copy. Sits at the SAME x as the star above it — that shared
            axis is the whole point of the column, so nothing may share this corner. */}
        <button
          type="button"
          onClick={onQuickAdd}
          aria-label={owned ? `${item.title} is in your collection` : `Add ${item.title} to your collection`}
          title={owned ? "Already in your collection" : "Add to my collection"}
          style={{
            position: "absolute", bottom: 8, right: 8, width: 32, height: 32, borderRadius: 999,
            border: "none", cursor: "pointer",
            /* DV8 — owned state reads FOREST with the Scorred seal (v8 ExploreView.jsx:124-126),
               not a red check: red is the "add" action, forest+seal is "it's on your shelf". */
            background: owned ? "var(--forest)" : "var(--stamp-red)", color: "var(--paper)", boxShadow: "0 2px 6px rgba(0,0,0,0.25)",
            display: "flex", alignItems: "center", justifyContent: "center",
          }}
        >
          {/* v8 ExploreView :126 — owned reads as a bold CHECK (18/3), not the seal */}
          {owned ? <Check size={18} strokeWidth={3} /> : <PlusCircle size={17} strokeWidth={2} />}
        </button>
      </div>

      {/* §13 — title + brand only. "N own · N want" belonged to the detail page; on a
          140px tile it turned every card into a stat block.

          The verification mark lives HERE, not on the photo — v7 renders it as a bare 16px
          `ReviewIcon` at the END of this caption row (ExploreView.jsx). It is a passive
          marker, not a control, so it never belonged in the tap-target column, and moving
          it off the photo is what lets the star and + share one clean axis.
          (Supersedes DV7-09 §13's "bottom-right of the photo" — founder QA 2026-08-09
          asked for one column, and three marks on the photo is not one column.) */}
      <Link href={`/db/${encodeURIComponent(item.sku)}`} style={{ textDecoration: "none", color: "inherit" }}>
        <div style={{ padding: "9px 10px 11px" }}>
          <div style={{ fontSize: 12.5, fontWeight: 600, lineHeight: 1.3, color: "var(--ink)", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden", minHeight: 32 }}>
            {item.title}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 5, marginTop: 3 }}>
            <span style={{ flex: 1, minWidth: 0, fontSize: 10.5, color: "var(--ink-faint)", fontFamily: "var(--font-mono)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {item.brand}
            </span>
            {/* DV8 §3#13 — v8 ReviewIcon wording (shared.jsx:1079-1096): "Scorred
                Reviewed" / "Pending Review". "Verified" is retired terminology (the
                Aug 16-24 "Scorred Reviewed" relabel); clock stroke 2.4. */}
            {item.is_verified ? (
              <span
                title="Scorred Reviewed"
                aria-label="Scorred Reviewed"
                style={{ width: 16, height: 16, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center" }}
              >
                <SealMark size={16} />
              </span>
            ) : item.pending ? (
              <span
                title="Pending Review"
                aria-label="Pending Review"
                style={{
                  width: 16, height: 16, borderRadius: 999, flexShrink: 0,
                  background: "var(--bone-deep)", border: "1px solid var(--border-strong)", color: "var(--ink-faint)",
                  display: "flex", alignItems: "center", justifyContent: "center",
                }}
              >
                <Clock size={10} strokeWidth={2.4} />
              </span>
            ) : null}
          </div>
        </div>
      </Link>
    </div>
  );
}
