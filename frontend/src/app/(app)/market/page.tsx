"use client";

import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Search, SlidersHorizontal, Heart, X, Plus, Shield, ShoppingBag, Eye, Tag, MessageSquare } from "lucide-react";
import { api } from "@/lib/api";
import { usePullRefresh } from "@/lib/pullRefresh";
import { useUser } from "@/lib/auth-context";
import { ApiListing, ApiPost, MarketCard, refTone } from "@/components/cards";
import { Avatar, Button, Money, ProductPhoto } from "@/components/ui";
import { conditionsFor } from "@/lib/catalog";
import { FilterSheet, AppliedFilterTags, SortDropdown, fsActiveCount, CAT_FILTER_OPTS, type FsField, type FsValues, type FsRange } from "@/components/FilterSheet";
import { haptic } from "@/lib/haptics";
import { busyWhile } from "@/lib/navState";

// QA 2026-08-04 §6 — the keep-for-later action is a LIKE that lives exactly as long
// as the listing (the browse query is pinned to status == "available"). Saving-for-later
// across time is what the catalogue wishlist is for. DV8 §6 settled the surface WORD:
// the heart reads "Saved" everywhere (quick filter, sort, header, empty state) while
// the mechanism stays the like endpoint.
// v9: sort is a dropdown on the results row, with spelled-out labels. v9's code keeps
// "Most saved" as a 4th option (its changelog lists 3) — code is truth.
const SORTS = [
  { id: "new", label: "Newest" },
  { id: "low", label: "Price: low to high" },
  { id: "high", label: "Price: high to low" },
  { id: "liked", label: "Most saved" },
];
type SortId = "new" | "low" | "high" | "liked";

const ISO_SORTS = [
  { id: "new", label: "Newest" },
  { id: "budgetHigh", label: "Budget: high to low" },
  { id: "budgetLow", label: "Budget: low to high" },
];
type IsoSort = "new" | "budgetHigh" | "budgetLow";

// ── v9 shared filter sheet definitions ──
// For sale: two switches on top, then Category, Price range, and Condition — which
// only opens once a category is picked (condition words differ by category: figures
// MISB/MIB, TCG Mint/Played). v9 shows one flat, de-duplicated condition list.
const SALE_DEF: FsValues = { saved: false, mine: false, cats: [], price: { min: "", max: "" }, conds: [] };
const SALE_FIELDS: FsField[] = [
  { id: "saved", label: "Saved only", type: "toggle" },
  { id: "mine", label: "Listed by me", type: "toggle" },
  { id: "cats", label: "Category", type: "multi", options: CAT_FILTER_OPTS },
  { id: "price", label: "Price", type: "range" },
  {
    id: "conds", label: "Condition", type: "multi",
    optionsFor: (d) => ((d.cats as string[]) ?? [])
      .flatMap((id) => conditionsFor(id))
      .filter((o, i, a) => a.findIndex((x) => x.id === o.id) === i)
      .map((o) => ({ id: o.id, label: o.label })),
    disabledNote: (d) => (((d.cats as string[]) ?? []).length ? null : "Pick a category first"),
  },
];
// Wanted: Category + Max budget (upper bound only).
const ISO_DEF: FsValues = { cats: [], budget: { min: "", max: "" } };
const ISO_FIELDS: FsField[] = [
  { id: "cats", label: "Category", type: "multi", options: CAT_FILTER_OPTS },
  { id: "budget", label: "Max budget", type: "range", maxOnly: true },
];

/** Listing query for a filter value — shared by the grid fetch and the sheet's live count. */
function saleParams(f: FsValues, sort: string, q: string, pageNum: number, limit: number) {
  const p = new URLSearchParams();
  p.set("limit", String(limit));
  p.set("page", String(pageNum));
  p.set("sort", sort);
  if (q.trim()) p.set("q", q.trim());
  (f.cats as string[]).forEach((c) => p.append("category", c));
  // DV8-10 — condition ids are the stored per-category ids; conditionLabel handles legacy.
  (f.conds as string[]).forEach((c) => p.append("condition", c));
  const price = f.price as FsRange;
  if (price.min) p.set("min_price", String(Number(price.min) * 100));
  if (price.max) p.set("max_price", String(Number(price.max) * 100));
  if (f.saved) p.set("liked", "true");
  if (f.mine) p.set("mine", "true"); // server-side since v9 (was a client pass)
  return p.toString();
}

/** True below 360px — v9 [6] shortens the Market search placeholder to "Search". */
function useNarrow() {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 359px)");
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return narrow;
}

const PAGE_SIZE = 24;

// ── Search field with the filter trigger living INSIDE it (v8 Database pattern),
// plus the board's red primary action to its right (v8 MarketView MarketSearchRow).
function MarketSearchRow({ q, onQ, placeholder, activeCount, onFilter, actionLabel, actionHref, actionIcon: ActionIcon }: {
  q: string; onQ: (v: string) => void; placeholder: string;
  activeCount: number; onFilter: () => void;
  actionLabel: string; actionHref: string; actionIcon: React.ElementType;
}) {
  const narrow = useNarrow();
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "12px 16px" }}>
      <div style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 9, height: 44, padding: "0 14px", borderRadius: 12, border: "1px solid var(--border-strong)", background: "var(--paper-soft)" }}>
        <Search size={18} style={{ color: "var(--ink-faint)", flexShrink: 0 }} />
        <input value={q} onChange={(e) => onQ(e.target.value)} placeholder={narrow ? "Search" : placeholder} aria-label={placeholder}
          style={{ flex: 1, minWidth: 0, border: "none", background: "transparent", outline: "none", fontFamily: "var(--font-body)", fontSize: 14.5, color: "var(--ink)" }} />
        {q && (
          <button type="button" onClick={() => onQ("")} aria-label="Clear search" style={{ background: "none", border: "none", padding: 0, cursor: "pointer", color: "var(--ink-faint)", display: "flex", flexShrink: 0 }}>
            <X size={15} />
          </button>
        )}
        <span style={{ width: 1, height: 20, background: "var(--border-strong)", flexShrink: 0 }} />
        <button type="button" onClick={onFilter} aria-label={`Filters${activeCount ? ` · ${activeCount} active` : ""}`} style={{
          display: "flex", alignItems: "center", gap: 4, flexShrink: 0, padding: 0, marginRight: -2,
          background: "none", border: "none", cursor: "pointer",
          color: activeCount ? "var(--stamp-red-ink)" : "var(--ink-mute)",
        }}>
          <SlidersHorizontal size={18} strokeWidth={2} />
          {activeCount > 0 && <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, fontWeight: 700 }}>{activeCount}</span>}
        </button>
      </div>
      <Link href={actionHref} style={{
        display: "flex", alignItems: "center", gap: 5, height: 44, padding: "0 13px", flexShrink: 0,
        borderRadius: 12, background: "var(--stamp-red)", textDecoration: "none",
        fontFamily: "var(--font-body)", fontSize: 13, fontWeight: 700, color: "#fff", letterSpacing: "-0.01em", whiteSpace: "nowrap",
      }}>
        <ActionIcon size={15} strokeWidth={2.4} />
        {actionLabel}
      </Link>
    </div>
  );
}

// ── Wanted card — an ISO shown as a product tile, mirroring MarketCard (v8 WantedCard).
// "Message" opens a DM to the author with the wanted item as context — the exact
// mechanism ISOCard uses on the feed (POST /threads → /chat/{id}); hidden on own posts.
function WantedCard({ post }: { post: ApiPost }) {
  const router = useRouter();
  const { user } = useUser();
  const [dmBusy, setDmBusy] = useState(false);
  const [liked, setLiked] = useState(post.is_liked ?? false);
  const [likeBusy, setLikeBusy] = useState(false);
  const isOwn = !!user && user.id === post.user_id;

  const title = post.iso_item ?? post.title ?? post.body.slice(0, 60);

  // Same glass heart as MarketCard, on the post's own like endpoint.
  async function toggleLike(e: React.MouseEvent) {
    e.preventDefault();
    if (likeBusy) return;
    haptic();
    const next = !liked;
    setLiked(next); // optimistic
    setLikeBusy(true);
    try { await api.post(`/posts/${post.id}/like`); }
    catch { setLiked(!next); }
    finally { setLikeBusy(false); }
  }

  // DV8 §10#22 (v8 Chat.jsx:90) — an EDITABLE draft, never auto-sent: create/reuse
  // the pair thread with NO initial_message, then open the chat composer pre-filled
  // + focused (?draft=1&intent=iso); a referenced catalogue sku rides the first send.
  async function haveThis(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (dmBusy) return;
    setDmBusy(true);
    try {
      const thread = await busyWhile(api.post<{ id: string }>("/threads", {
        other_user_id: post.user_id,
      }));
      const skuQs = post.ref_sku ? `&sku=${encodeURIComponent(post.ref_sku)}` : "";
      router.push(`/chat/${thread.id}?draft=1&intent=iso&title=${encodeURIComponent(title)}${skuQs}`);
    } catch {
      router.push("/inbox");
    } finally {
      setDmBusy(false);
    }
  }

  // QA design-consistency (founder 2026-09-13, round 2) — the Wanted tile is a
  // STRUCTURAL TWIN of MarketCard: same Link shell with hover lift + shadow,
  // same glass heart on the photo, same body rows (title → money → author →
  // 36px teal CTA). The condition/city pills moved to the post detail page —
  // MarketCard shows none on the tile either. Wanted keeps only the BUDGET
  // micro-label and the teal "Message" CTA (v8 WantedCard).
  return (
    <Link
      href={`/post/${post.id}`}
      onMouseEnter={(e) => { e.currentTarget.style.transform = "scale(1.025) translateY(-3px)"; e.currentTarget.style.boxShadow = "var(--card-shadow-lifted)"; }}
      onMouseLeave={(e) => { e.currentTarget.style.transform = ""; e.currentTarget.style.boxShadow = "var(--card-shadow)"; }}
      onPointerDown={(e) => { e.currentTarget.style.transform = "scale(0.96)"; e.currentTarget.style.boxShadow = "none"; }}
      onPointerUp={(e) => { e.currentTarget.style.transform = ""; e.currentTarget.style.boxShadow = "var(--card-shadow)"; }}
      onPointerLeave={(e) => { e.currentTarget.style.transform = ""; e.currentTarget.style.boxShadow = "var(--card-shadow)"; }}
      style={{
        background: "var(--card-surface)",
        border: `1px solid ${isOwn ? "var(--verified-teal)" : "var(--slate-200)"}`,
        borderRadius: 16, overflow: "hidden", textAlign: "left",
        padding: 0, display: "flex", flexDirection: "column", textDecoration: "none",
        boxShadow: "var(--card-shadow)", transition: "transform 80ms var(--ease-out), box-shadow 80ms",
      }}
    >
      <div style={{ position: "relative" }}>
        <ProductPhoto tone={refTone(post.ref_sku ?? null)} src={post.images[0]} ratio="1/1" rounded={0} />
        <div
          onClick={toggleLike}
          title={liked ? "Unlike" : "Like"}
          style={{
            position: "absolute", bottom: 8, right: 8, width: 32, height: 32, borderRadius: 10,
            background: liked ? "rgba(255,36,66,0.80)" : "rgba(15,23,42,0.46)",
            backdropFilter: "blur(8px)", WebkitBackdropFilter: "blur(8px)",
            border: "1px solid rgba(255,255,255,0.20)",
            display: "flex", alignItems: "center", justifyContent: "center",
            color: "var(--paper)", cursor: likeBusy ? "default" : "pointer", transition: "background 150ms",
          }}
        >
          <Heart size={16} fill={liked ? "var(--stamp-red)" : "none"} />
        </div>
      </div>

      <div style={{ padding: "11px 12px 14px", display: "flex", flexDirection: "column", gap: 6, flex: 1 }}>
        <div style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.25, color: "var(--ink)", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden", minHeight: 32 }}>{title}</div>

        <div style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--ink-faint)", letterSpacing: "0.04em" }}>BUDGET</span>
          {/* iso_budget arrives in PAISE (same as ISOCard) — divide before rendering. */}
          <span style={{ fontSize: 15, fontWeight: 700, whiteSpace: "nowrap", flexShrink: 0 }}>
            {post.iso_budget ? <Money value={Math.round(Number(post.iso_budget) / 100)} /> : "Open"}
          </span>
        </div>

        {/* v8 MarketView.jsx WantedCard — plain non-navigating author row (no gold frame,
            no timestamp): avatar + @handle + shield vouch count on others' posts. */}
        <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: "var(--ink-faint)" }}>
          <Avatar name={post.name ?? "?"} photo={post.avatar_url} size={16} />
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>@{post.handle}</span>
          {!isOwn && (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 3, flexShrink: 0 }}>
              <Shield size={12} strokeWidth={2} style={{ color: "var(--verified-teal)" }} />
              {post.vouches_count ?? 0}
            </span>
          )}
        </div>

        {!isOwn && (
          <div
            role="button"
            tabIndex={0}
            onClick={haveThis}
            style={{
              display: "flex", alignItems: "center", justifyContent: "center", gap: 6, width: "100%", marginTop: "auto", height: 36,
              borderRadius: 10, border: "1px solid var(--verified-teal)", background: "var(--verified-teal-soft)",
              color: "var(--verified-teal)", cursor: dmBusy ? "default" : "pointer",
              fontFamily: "var(--font-body)", fontWeight: 700, fontSize: 12.5,
            }}
          >
            <MessageSquare size={14} />{dmBusy ? "Opening…" : "Message"}
          </div>
        )}
      </div>
    </Link>
  );
}

export default function MarketPage() {
  const [board, setBoard] = useState<"sale" | "wanted">("sale");

  // ── For-sale board state ──
  const [list, setList] = useState<ApiListing[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [saleTabCount, setSaleTabCount] = useState(0);

  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [sort, setSort] = useState<SortId>("new");
  const [sf, setSf] = useState<FsValues>(SALE_DEF);
  const [sheet, setSheet] = useState<string | null>(null); // null | "all" | a field id
  const savedOnly = !!sf.saved, mineOnly = !!sf.mine;

  // Debounce the search box so each keystroke doesn't hit the API.
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query), 300);
    return () => clearTimeout(t);
  }, [query]);

  const buildParams = useCallback(
    (pageNum: number) => saleParams(sf, sort, debouncedQuery, pageNum, PAGE_SIZE),
    [sf, sort, debouncedQuery],
  );

  // Refetch from page 1 whenever a filter/search/sort changes.
  useEffect(() => {
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- flips the loading flag for the fetch this effect starts; resolved async in .finally
    setLoading(true);
    api.get<{ items: ApiListing[]; total: number; has_more: boolean }>(`/listings?${buildParams(1)}`)
      .then((d) => { if (!cancelled) { setList(d?.items ?? []); setTotal(d?.total ?? 0); setHasMore(d?.has_more ?? false); setPage(1); } })
      .catch(console.error)
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [buildParams]);

  // Board-tab count — the UNFILTERED listing total (v8 shows it beside "For sale").
  useEffect(() => {
    api.get<{ total: number }>("/listings?limit=1").then((d) => setSaleTabCount(d?.total ?? 0)).catch(() => {});
  }, []);

  const loadMore = () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    const next = page + 1;
    api.get<{ items: ApiListing[]; has_more: boolean }>(`/listings?${buildParams(next)}`)
      .then((d) => { setList((cur) => [...cur, ...(d?.items ?? [])]); setHasMore(d?.has_more ?? false); setPage(next); })
      .catch(console.error)
      .finally(() => setLoadingMore(false));
  };

  const activeCount = fsActiveCount(SALE_FIELDS, sf, SALE_DEF);
  const resetAll = () => { setSf(SALE_DEF); setSort("new"); setQuery(""); };

  const filtersActive = activeCount > 0 || debouncedQuery.trim() !== "";
  const isEmpty = !loading && total === 0 && !filtersActive;

  const shown = list;
  const shownCount = total;

  // ── Wanted (ISO) board state ──
  // Data source: the feed with its server-side type filter (routers/feed.py takes
  // `type` and pins Post.type == "iso"); there is no /posts list endpoint. Search,
  // category, sort and budget then run client-side over that page (v8 parity).
  const [allIso, setAllIso] = useState<ApiPost[]>([]);
  const [isoLoading, setIsoLoading] = useState(true);
  const [isoQuery, setIsoQuery] = useState("");
  const [isf, setIsf] = useState<FsValues>(ISO_DEF);
  const [isoSort, setIsoSort] = useState<IsoSort>("new");

  useEffect(() => {
    let cancelled = false;
    api.get<{ items: ApiPost[] }>("/feed?type=iso&sort=latest&limit=50")
      .then((d) => { if (!cancelled) setAllIso(d?.items ?? []); })
      .catch(console.error)
      .finally(() => { if (!cancelled) setIsoLoading(false); });
    return () => { cancelled = true; };
  }, []);

  // Pull down to refresh: both boards and the tab count. Keeps the filters; if one is
  // changed meanwhile, that newer load wins.
  const paramsRef = useRef("");
  useEffect(() => { paramsRef.current = buildParams(1); }, [buildParams]);
  const version = usePullRefresh(async () => {
    const qs = buildParams(1);
    const [sale, count, iso] = await Promise.all([
      api.get<{ items: ApiListing[]; total: number; has_more: boolean }>(`/listings?${qs}`),
      api.get<{ total: number }>("/listings?limit=1"),
      api.get<{ items: ApiPost[] }>("/feed?type=iso&sort=latest&limit=50"),
    ]);
    setSaleTabCount(count?.total ?? 0);
    setAllIso(iso?.items ?? []);
    if (paramsRef.current !== qs) return;
    setList(sale?.items ?? []); setTotal(sale?.total ?? 0); setHasMore(sale?.has_more ?? false); setPage(1);
  });

  const isoActiveCount = fsActiveCount(ISO_FIELDS, isf, ISO_DEF);
  const isoReset = () => { setIsf(ISO_DEF); setIsoSort("new"); setIsoQuery(""); };

  // Search + filters over the fetched ISO page (no sort) — also the sheet's live count.
  const runIso = useCallback((f: FsValues) => {
    let l = allIso;
    if (isoQuery.trim()) {
      const q = isoQuery.toLowerCase();
      l = l.filter((p) => `${p.iso_item ?? ""} ${p.body} ${p.name ?? ""} ${p.handle ?? ""} ${p.iso_city ?? ""}`.toLowerCase().includes(q));
    }
    const cats = f.cats as string[];
    if (cats.length > 0) l = l.filter((p) => cats.includes(p.category ?? ""));
    // Budget input is rupees; iso_budget is paise. Open-budget posts (no figure)
    // pass a max-budget filter — v8 treats them as 0.
    const max = (f.budget as FsRange).max;
    if (max !== "") l = l.filter((p) => (p.iso_budget ?? 0) / 100 <= Number(max));
    return l;
  }, [allIso, isoQuery]);

  const isoList = useMemo(() => {
    let l = runIso(isf);
    if (isoSort === "budgetHigh") l = [...l].sort((a, b) => (b.iso_budget ?? 0) - (a.iso_budget ?? 0));
    else if (isoSort === "budgetLow") l = [...l].sort((a, b) => (a.iso_budget ?? 0) - (b.iso_budget ?? 0));
    return l;
  }, [runIso, isf, isoSort]);

  const BOARDS = [
    { id: "sale" as const, label: "For sale", icon: ShoppingBag, count: saleTabCount },
    { id: "wanted" as const, label: "Wanted", icon: Eye, count: allIso.length },
  ];

  return (
    // Unified 680px column (founder, 2026-07-11) — was the 1100px grid width,
    // which made Market read wider than every sibling page.
    <div className="w-full max-w-[680px] flex flex-col">
      <div className="sticky top-0 z-10 bg-[var(--paper)] border-b border-[var(--slate-200)]">

        {/* Board tabs — selling vs looking (v8 MarketView.jsx:197). Not the shared
            Segmented: v8 gives Market its own slate-100 pill group with icon+count. */}
        <div style={{ display: "flex", gap: 4, margin: "12px 16px 0", background: "var(--slate-100)", borderRadius: 14, padding: 4 }}>
          {BOARDS.map((b) => {
            const on = board === b.id;
            const BIcon = b.icon;
            return (
              <button key={b.id} type="button" onClick={() => setBoard(b.id)} style={{
                flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
                border: "none", cursor: "pointer", borderRadius: 10, padding: "8px 6px",
                background: on ? "var(--paper)" : "transparent",
                color: on ? "var(--ink)" : "var(--slate-500)",
                fontFamily: "var(--font-body)", fontWeight: on ? 700 : 500, fontSize: 13.5,
                boxShadow: on ? "var(--shadow-2)" : "none", transition: "all 130ms", whiteSpace: "nowrap",
              }}>
                <BIcon size={16} strokeWidth={on ? 2.3 : 1.9} />
                {b.label}
                <span style={{ fontFamily: "var(--font-mono)", fontSize: 11.5, color: on ? "var(--ink-faint)" : "var(--slate-400)" }}>{b.count}</span>
              </button>
            );
          })}
        </div>

        {/* One search row per board: funnel INSIDE the field + red primary action.
            "Sell item" → your own profile (opens on the Collection tab — our sell
            flow starts from an item's List-for-sale toggle, not a standalone form).
            v8 Sep-20 (MarketView goToMySpace({sell:true})) — the ?sell=1 flag makes
            My Space open its sell-intro modal ("you can only sell owned items"). */}
        {board === "sale" ? (
          <MarketSearchRow q={query} onQ={setQuery} placeholder="Search listings"
            activeCount={activeCount} onFilter={() => setSheet("all")}
            actionLabel="Sell item" actionIcon={Tag} actionHref="/profile?sell=1" />
        ) : (
          <MarketSearchRow q={isoQuery} onQ={setIsoQuery} placeholder="Search wanted"
            activeCount={isoActiveCount} onFilter={() => setSheet("all")}
            actionLabel="Post wanted" actionIcon={Plus} actionHref="/compose?type=iso" />
        )}

        {/* v9: applied filters as removable red tags under the search row. */}
        {board === "sale"
          ? <AppliedFilterTags fields={SALE_FIELDS} value={sf} defaults={SALE_DEF} onChange={setSf} onOpen={setSheet} style={{ padding: "0 16px 12px", marginTop: -2 }} />
          : <AppliedFilterTags fields={ISO_FIELDS} value={isf} defaults={ISO_DEF} onChange={setIsf} onOpen={setSheet} style={{ padding: "0 16px 12px", marginTop: -2 }} />}
      </div>

      {/* ── Content ── */}
      {board === "wanted" ? (
        <>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "16px 18px 10px" }}>
            <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--ink-faint)", letterSpacing: "0.04em" }}>
              {isoList.length} {isoList.length === 1 ? "ITEM WANTED" : "ITEMS WANTED"}
            </span>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              {isoActiveCount > 0 && (
                <button type="button" onClick={isoReset} style={{ background: "none", border: "none", padding: 0, cursor: "pointer", color: "var(--stamp-red-ink)", fontFamily: "var(--font-body)", fontWeight: 600, fontSize: 12.5 }}>Clear filters</button>
              )}
              <SortDropdown value={isoSort} options={ISO_SORTS} onChange={(v) => setIsoSort(v as IsoSort)} />
            </div>
          </div>
          {isoLoading ? (
            /* QA design-consistency — same responsive grid as the For-sale board
               (2-up mobile, 3-up from sm), not a hardcoded 2-up. */
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3.5 px-3.5 pb-8">
              {Array.from({ length: 4 }).map((_, i) => <div key={i} style={{ borderRadius: 16, background: "var(--slate-100)", aspectRatio: "1/1.5" }} />)}
            </div>
          ) : isoList.length === 0 ? (
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", padding: "48px 32px", textAlign: "center", gap: 11, color: "var(--ink-faint)" }}>
              <Eye size={28} style={{ opacity: 0.3 }} />
              <div style={{ fontSize: 14, fontWeight: 600, color: "var(--ink)" }}>{allIso.length === 0 ? "Nobody’s hunting yet" : "Nothing matches these filters"}</div>
              <div style={{ fontSize: 13, lineHeight: 1.55, maxWidth: 260 }}>
                {allIso.length === 0 ? "Post an ISO and collectors with the piece will reach out." : "Try widening the category or budget."}
              </div>
              {allIso.length === 0 ? (
                <Link href="/compose?type=iso" style={{ textDecoration: "none" }}>
                  <Button variant="primary" icon={<Plus size={16} />}>Post an ISO</Button>
                </Link>
              ) : (
                <button type="button" onClick={isoReset} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--stamp-red-ink)", fontWeight: 600, fontFamily: "var(--font-body)", fontSize: 13 }}>Clear filters</button>
              )}
            </div>
          ) : (
            <div key={version} className="grid grid-cols-2 sm:grid-cols-3 gap-3.5 px-3.5 pb-8">
              {isoList.map((p) => <WantedCard key={p.id} post={p} />)}
            </div>
          )}
        </>
      ) : loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3.5 px-3.5 py-5">
          {Array.from({ length: 6 }).map((_, i) => <div key={i} style={{ borderRadius: 20, background: "var(--slate-100)", aspectRatio: "1/1.4" }} />)}
        </div>
      ) : isEmpty ? (
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", textAlign: "center", padding: "64px 32px" }}>
          <div style={{ width: 64, height: 64, borderRadius: 18, background: "var(--slate-100)", border: "1px solid var(--slate-200)", color: "var(--slate-400)", display: "flex", alignItems: "center", justifyContent: "center", marginBottom: 18 }}>
            <ShoppingBag size={28} />
          </div>
          <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 19, letterSpacing: "-0.01em" }}>Nothing listed yet</div>
          <div style={{ fontSize: 13.5, color: "var(--ink-faint)", marginTop: 7, maxWidth: 270, lineHeight: 1.55 }}>
            Pick something from your collection and flip <b style={{ color: "var(--ink-soft)" }}>List for sale</b> — it shows up here instantly.
          </div>
          {/* v8 Sep-20 — same goToMySpace({sell:true}) hop as the search row's Sell item. */}
          <Link href="/profile?sell=1" style={{ textDecoration: "none", marginTop: 20 }}>
            <Button variant="primary" icon={<Tag size={17} />}>Sell an item</Button>
          </Link>
        </div>
      ) : (
        <>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "16px 18px 10px" }}>
            <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--ink-faint)", letterSpacing: "0.04em" }}>
              {savedOnly ? `${shownCount} SAVED` : mineOnly ? `${shownCount} LISTED BY YOU` : `${shownCount} ${shownCount === 1 ? "LISTING" : "LISTINGS"}`}
            </span>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              {filtersActive && (
                <button type="button" onClick={resetAll} style={{ background: "none", border: "none", padding: 0, cursor: "pointer", color: "var(--stamp-red-ink)", fontFamily: "var(--font-body)", fontWeight: 600, fontSize: 12.5 }}>Clear filters</button>
              )}
              <SortDropdown value={sort} options={SORTS} onChange={(v) => setSort(v as SortId)} />
            </div>
          </div>
          {/* v8:420 — gap 14, 14px sides, 32px bottom: byte-matches the Wanted
              board's grid so the two boards agree (sm:grid-cols-3 kept — web). */}
          <div key={version} className="grid grid-cols-2 sm:grid-cols-3 gap-3.5 px-3.5 pb-8">
            {shown.map((l) => <MarketCard key={l.id} listing={l} />)}
            {shown.length === 0 && (
              <div style={{ gridColumn: "1 / -1", display: "flex", flexDirection: "column", alignItems: "center", padding: "44px 0", color: "var(--ink-faint)", textAlign: "center" }}>
                {savedOnly ? <Heart size={26} style={{ opacity: 0.35 }} /> : mineOnly ? <Tag size={26} style={{ opacity: 0.35 }} /> : <SlidersHorizontal size={26} style={{ opacity: 0.35 }} />}
                <div style={{ fontSize: 13.5, marginTop: 10 }}>
                  {savedOnly ? "Nothing saved yet." : mineOnly ? "You have nothing listed right now." : "No listings match these filters."}
                </div>
                {savedOnly && !mineOnly ? (
                  <div style={{ fontSize: 12.5, marginTop: 4, color: "var(--ink-ghost)" }}>Tap the heart on any listing to keep it here while it&rsquo;s live.</div>
                ) : (
                  <button type="button" onClick={resetAll} style={{ marginTop: 10, background: "none", border: "none", cursor: "pointer", color: "var(--stamp-red-ink)", fontWeight: 600, fontFamily: "var(--font-body)", fontSize: 13 }}>Clear filters</button>
                )}
              </div>
            )}
          </div>
          {hasMore && (
            <div style={{ display: "flex", justifyContent: "center", padding: "8px 20px 28px" }}>
              <button type="button" onClick={loadMore} disabled={loadingMore} style={{ height: 42, padding: "0 22px", borderRadius: 13, border: "1px solid var(--slate-200)", background: "var(--card-surface)", color: "var(--ink)", fontFamily: "var(--font-body)", fontWeight: 600, fontSize: 14, cursor: loadingMore ? "wait" : "pointer" }}>
                {loadingMore ? "Loading…" : "Load more"}
              </button>
            </div>
          )}
        </>
      )}

      {/* v9 shared filter sheet. For sale counts on the server (limit=1 → total) so the
          number matches what Apply will show; Wanted counts the fetched ISO page. */}
      {sheet && (board === "sale"
        ? <FilterSheet fields={SALE_FIELDS} value={sf} defaults={SALE_DEF} focus={sheet} subtitle="For sale" noun={["listing", "listings"]}
            countFor={(d) => api.get<{ total: number }>(`/listings?${saleParams(d, sort, debouncedQuery, 1, 1)}`).then((r) => r?.total ?? 0)}
            onApply={(v) => { setSf(v); setSheet(null); }} onClose={() => setSheet(null)} />
        : <FilterSheet fields={ISO_FIELDS} value={isf} defaults={ISO_DEF} focus={sheet} subtitle="Wanted" noun={["request", "requests"]}
            countFor={(d) => runIso(d).length}
            onApply={(v) => { setIsf(v); setSheet(null); }} onClose={() => setSheet(null)} />)}
    </div>
  );
}
