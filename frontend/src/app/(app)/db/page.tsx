"use client";

import { Suspense, useCallback, useEffect, useState, useRef } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Search, SlidersHorizontal, X, Plus, PlusCircle, Star, Check, Clock, Info } from "lucide-react";
import { api } from "@/lib/api";
import { usePullRefresh } from "@/lib/pullRefresh";
import { useUser } from "@/lib/auth-context";
import { ProductPhoto, Button, SealMark } from "@/components/ui";
import { fireToast, fireXpToast } from "@/components/gamification";
import { FilterSheet, AppliedFilterTags, SortDropdown, fsActiveCount, type FsField, type FsValues } from "@/components/FilterSheet";
import { ADD_CATEGORIES } from "@/lib/catalog";
import { compactCount, dbFilterFields } from "@/lib/catalogueFields";
import { haptic } from "@/lib/haptics";

/**
 * Database tab (`/db`) — design_v9 ExploreView.jsx (founder 2026-12-17).
 *
 * ONE category at a time, picked from chips with a short entry count (1.2k); the pick is
 * remembered. Every filter belongs to that category: v9's curated fields (Brand, Line,
 * Franchise…, catalogue_fields.json) plus "Reviewed only" and "Not in my collection", in the
 * shared filter sheet with a live "Show N items". Applied filters are removable red tags.
 * Search stays inside the category; with no matches it offers "N in <other category> →".
 * Sort is a dropdown on the results row (Most owned default; Newest = release year — v9,
 * reverses QA #15). 20 per page with "Show 20 more".
 *
 * Tiles: star = wishlist (top-right); a labelled pill bottom-right — red "Add" quick-adds,
 * green "Owned" opens the entry (v9 [5]); the seal / clock at the end of the caption row =
 * Reviewed by Scorred / Pending review (Scorred-ingested entries count as reviewed).
 * The ⓘ line opens "How the database works" with a key to those marks.
 */

interface DbItem {
  sku: string;
  title: string;
  brand: string;
  category: string;
  thumbnail_url: string | null;
  reviewed: boolean;
  owners_count: number;
  wishlists_count: number;
  viewer_status: string | null;
}
type SortId = "owned" | "wishlisted" | "newest";
const SORTS = [
  { id: "owned", label: "Most owned" },
  { id: "wishlisted", label: "Most wishlisted" },
  { id: "newest", label: "Newest" },
];
const PAGE_SIZE = 20;
const CAT_KEY = "scorred.dbCat";
const FLAG_FIELDS: FsField[] = [
  { id: "reviewed", label: "Reviewed only", type: "toggle" },
  { id: "notOwned", label: "Not in my collection", type: "toggle" },
];

const OWNS = (s: string | null) => s === "owned" || s === "preorder";
const TILE_TONES = ["ink", "red", "teal", "gold", "plum", "forest"] as const;
const toneOf = (sku: string) => {
  let h = 0;
  for (let i = 0; i < sku.length; i++) h = (h * 31 + sku.charCodeAt(i)) >>> 0;
  return TILE_TONES[h % TILE_TONES.length];
};

/** Browse query for a category + filter value (also the sheet's live count, limit=1). */
function browseQuery(cat: string, f: FsValues, fieldIds: string[], q: string, sort: string, page: number, limit: number) {
  const p = new URLSearchParams({ category: cat, sort, page: String(page), limit: String(limit) });
  if (q.trim()) p.set("q", q.trim());
  const picked: Record<string, string[]> = {};
  for (const id of fieldIds) {
    const v = (f[id] as string[] | undefined) ?? [];
    if (v.length) picked[id] = v;
  }
  if (Object.keys(picked).length) p.set("fields", JSON.stringify(picked));
  if (f.reviewed) p.set("reviewed", "true");
  if (f.notOwned) p.set("not_owned", "true");
  return p.toString();
}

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
  const { user } = useUser();

  const [cat, setCatState] = useState<string | null>(null);
  const [facets, setFacets] = useState<{ counts: Record<string, number>; tcg_sets: Record<string, { id: string; count: number }[]> }>({ counts: {}, tcg_sets: {} });
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [sort, setSort] = useState<SortId>("owned");
  const [flt, setFlt] = useState<FsValues>({});
  const [sheet, setSheet] = useState<string | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const [items, setItems] = useState<DbItem[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loadingMore, setLoadingMore] = useState(false);
  // Tagged with the search + category it answers, so a stale answer never shows.
  const [elsewhere, setElsewhere] = useState<{ key: string; list: { id: string; label: string; n: number }[] }>({ key: "", list: [] });

  // Old links to /db?add=1 (the phone header's + used it) go to the add flow.
  const addFlag = searchParams.get("add") === "1";
  useEffect(() => { if (addFlag) router.replace("/add/database"); }, [addFlag, router]);

  // Category: last pick (localStorage), else your first interest, else Action Figures.
  // Read after mount so server and client render the same first frame.
  useEffect(() => {
    let saved: string | null = null;
    try { saved = localStorage.getItem(CAT_KEY); } catch { /* ignore */ }
    const valid = (c: string | null | undefined) => !!c && ADD_CATEGORIES.some((k) => k.id === c);
    const first = (user?.interests ?? []).find((i) => valid(i));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time hydration of a client-only preference
    setCatState(valid(saved) ? saved : first ?? "figures");
  }, [user?.interests]);
  const setCat = (id: string) => {
    setCatState(id); setFlt({});
    try { localStorage.setItem(CAT_KEY, id); } catch { /* ignore */ }
  };

  useEffect(() => {
    api.get<typeof facets>("/catalogue/facets").then((f) => f && setFacets(f)).catch(() => {});
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q), 300);
    return () => clearTimeout(t);
  }, [q]);

  const fields: FsField[] = cat ? [...FLAG_FIELDS, ...dbFilterFields(cat, facets.tcg_sets)] : FLAG_FIELDS;
  const fieldIds = fields.filter((f) => f.type === "multi").map((f) => f.id);
  const defaults: FsValues = Object.fromEntries(fields.map((f) => [f.id, f.type === "toggle" ? false : []]));
  const value: FsValues = { ...defaults, ...flt };
  const activeCount = fsActiveCount(fields, value, defaults);
  const fieldKey = fieldIds.join(",");
  const fltKey = JSON.stringify(flt);

  // Keyed on the serialised filter so a new-but-equal object doesn't refetch.
  const query = useCallback(
    (pg: number, limit = PAGE_SIZE, f?: FsValues) =>
      cat ? browseQuery(cat, f ?? (JSON.parse(fltKey) as FsValues), fieldKey ? fieldKey.split(",") : [], debouncedQ, sort, pg, limit) : "",
    [cat, fltKey, fieldKey, debouncedQ, sort],
  );

  useEffect(() => {
    if (!cat) return;
    let live = true;
    api.get<{ items: DbItem[]; total: number }>(`/catalogue/browse?${query(1)}`)
      .then((d) => { if (live) { setItems(d?.items ?? []); setTotal(d?.total ?? 0); setPage(1); } })
      .catch(() => { if (live) { setItems([]); setTotal(0); } });
    return () => { live = false; };
  }, [cat, query]);

  // Pull down to refresh. Keeps the category and filters; a newer choice wins.
  const queryRef = useRef(query);
  useEffect(() => { queryRef.current = query; }, [query]);
  usePullRefresh(async () => {
    if (!cat) return;
    const [d, f] = await Promise.all([
      api.get<{ items: DbItem[]; total: number }>(`/catalogue/browse?${query(1)}`),
      api.get<typeof facets>("/catalogue/facets"),
    ]);
    if (f) setFacets(f);
    if (queryRef.current !== query) return;
    setItems(d?.items ?? []); setTotal(d?.total ?? 0); setPage(1);
  });

  // Search with no matches here → "N in <other category> →".
  const elsewhereKey = `${cat}|${debouncedQ.trim()}`;
  const noHits = items !== null && items.length === 0;
  useEffect(() => {
    if (!cat || !debouncedQ.trim() || !noHits) return;
    let live = true;
    Promise.all(ADD_CATEGORIES.filter((k) => k.id !== cat).map((k) =>
      api.get<{ total: number }>(`/catalogue/browse?${new URLSearchParams({ category: k.id, q: debouncedQ.trim(), limit: "1" })}`)
        .then((d) => ({ id: k.id, label: k.short, n: d?.total ?? 0 })).catch(() => ({ id: k.id, label: k.short, n: 0 }))))
      .then((r) => { if (live) setElsewhere({ key: `${cat}|${debouncedQ.trim()}`, list: r.filter((x) => x.n > 0) }); });
    return () => { live = false; };
  }, [cat, debouncedQ, noHits]);
  const elsewhereList = elsewhere.key === elsewhereKey ? elsewhere.list : [];

  async function showMore() {
    if (loadingMore) return;
    setLoadingMore(true);
    try {
      const d = await api.get<{ items: DbItem[]; total: number }>(`/catalogue/browse?${query(page + 1)}`);
      setItems((prev) => [...(prev ?? []), ...(d?.items ?? [])]);
      setPage((p) => p + 1);
    } finally {
      setLoadingMore(false);
    }
  }

  async function toggleWishlist(it: DbItem) {
    if (OWNS(it.viewer_status)) { fireToast("Already in your collection"); return; }
    haptic();
    const on = it.viewer_status === "wishlist";
    const flip = (to: string | null) => setItems((prev) => prev?.map((x) => (x.sku === it.sku ? { ...x, viewer_status: to } : x)) ?? prev);
    flip(on ? null : "wishlist");
    try {
      const res = await api.post<{ wishlisted: boolean }>(`/catalogue/${encodeURIComponent(it.sku)}/wishlist`);
      fireToast(res.wishlisted ? "Added to your wishlist" : "Removed from your wishlist");
    } catch {
      flip(on ? "wishlist" : null);
      fireToast("Couldn't update your wishlist");
    }
  }

  // Quick add — one tap, so several can be added in a row; condition and price come later
  // (founder 2026-12-26, back to this from asking the price first).
  async function quickAdd(it: DbItem) {
    if (OWNS(it.viewer_status)) { router.push(`/db/${encodeURIComponent(it.sku)}`); return; }
    haptic();
    const prev = it.viewer_status;
    const set = (to: string | null, d: number) => setItems((p) => p?.map((x) => (x.sku === it.sku ? { ...x, viewer_status: to, owners_count: Math.max(0, x.owners_count + d) } : x)) ?? p);
    set("owned", 1);
    try {
      const res = await api.post<{ id: string; add_xp?: number; complete_xp?: number }>("/items", { sku: it.sku, quick: true, status: "owned" });
      if (res.add_xp && res.add_xp > 0) fireXpToast(res.add_xp, "Added to collection");
      else fireToast("Added to collection");
      if (!(res.complete_xp && res.complete_xp > 0)) setTimeout(() => fireToast("+20 XP when you add condition & price"), 2500);
    } catch (e) {
      if (e instanceof Error && e.message === "Already in your collection") fireToast("Already in your collection");
      else { set(prev, -1); fireToast(e instanceof Error && e.message ? e.message : "Couldn't add to your collection"); }
    }
  }

  const catTotal = cat ? facets.counts[cat] ?? 0 : 0;
  const catDef = ADD_CATEGORIES.find((k) => k.id === cat);
  const searching = debouncedQ.trim().length > 0;
  const shown = items?.length ?? 0;
  const chip = (on: boolean): React.CSSProperties => ({
    display: "inline-flex", alignItems: "center", gap: 5, height: 32, padding: "0 12px", borderRadius: 999, whiteSpace: "nowrap", flexShrink: 0, cursor: "pointer",
    fontFamily: "var(--font-body)", fontSize: 12.5, fontWeight: 600,
    border: on ? "1px solid var(--ink)" : "1px solid var(--border-strong)", background: on ? "var(--ink)" : "var(--paper)", color: on ? "var(--paper)" : "var(--ink-mute)",
  });

  return (
    <div className="w-full max-w-[680px] flex flex-col">
      {/* Desktop has no header +, so the title row carries Add item (phones use the AppBar's). */}
      <div className="hidden lg:flex" style={{ alignItems: "center", justifyContent: "space-between", padding: "16px 16px 0" }}>
        <span style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 21, letterSpacing: "-0.03em" }}>Database</span>
        <button type="button" onClick={() => router.push("/add/database")} style={{ display: "inline-flex", alignItems: "center", gap: 6, height: 38, padding: "0 14px", borderRadius: 10, border: "none", background: "var(--stamp-red)", color: "var(--paper)", cursor: "pointer", fontFamily: "var(--font-body)", fontSize: 13, fontWeight: 700 }}>
          <Plus size={15} strokeWidth={2.4} /> Add an item
        </button>
      </div>

      <button type="button" onClick={() => setInfoOpen(true)} style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 6, width: "calc(100% - 32px)", margin: "10px 16px 0", padding: 0, border: "none", background: "none", cursor: "pointer", fontFamily: "var(--font-body)", fontSize: 12.5, color: "var(--ink-faint)" }}>
        The collector-built database.
        <Info size={14} style={{ color: "var(--ink-mute)" }} />
      </button>

      {/* One category at a time — full names wrap onto two lines, each with a short count. */}
      <div role="tablist" aria-label="Category" style={{ display: "flex", flexWrap: "wrap", gap: 6, padding: "12px 16px 2px" }}>
        {ADD_CATEGORIES.map((k) => {
          const on = k.id === cat;
          return (
            <button key={k.id} type="button" role="tab" aria-selected={on} onClick={() => setCat(k.id)} style={chip(on)}>
              {k.chipLabel}
              <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, fontWeight: 700, opacity: on ? 0.7 : 0.6 }}>{compactCount(facets.counts[k.id] ?? 0)}</span>
            </button>
          );
        })}
      </div>

      <div style={{ padding: "10px 16px 0" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 9, height: 44, padding: "0 14px", borderRadius: 12, border: "1px solid var(--border-strong)", background: "var(--paper-soft)" }}>
          <Search size={18} style={{ color: "var(--ink-faint)", flexShrink: 0 }} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${catDef?.short ?? "items"}…`} aria-label={`Search ${catDef?.short ?? "items"}`}
            style={{ flex: 1, minWidth: 0, border: "none", background: "transparent", outline: "none", fontFamily: "var(--font-body)", fontSize: 14.5, color: "var(--ink)" }} />
          {q && (
            <button type="button" onClick={() => setQ("")} aria-label="Clear search" style={{ border: "none", background: "none", padding: 0, cursor: "pointer", color: "var(--ink-faint)", display: "flex" }}>
              <X size={16} />
            </button>
          )}
          <span style={{ width: 1, height: 20, background: "var(--border-strong)", flexShrink: 0 }} />
          <button type="button" onClick={() => setSheet("all")} aria-label={`Filters${activeCount ? ` · ${activeCount} active` : ""}`}
            style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0, padding: 0, marginRight: -2, background: "none", border: "none", cursor: "pointer", color: activeCount ? "var(--stamp-red-ink)" : "var(--ink-mute)" }}>
            <SlidersHorizontal size={18} />
            {activeCount > 0 && <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, fontWeight: 700 }}>{activeCount}</span>}
          </button>
        </div>
      </div>

      <AppliedFilterTags fields={fields} value={value} defaults={defaults} onChange={setFlt} onOpen={setSheet} style={{ padding: "10px 16px 0" }} />

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "12px 18px 8px" }}>
        <div style={{ fontSize: 12, color: "var(--ink-faint)" }}>
          {items === null ? "" : total > shown ? `Showing ${shown} of ${total.toLocaleString("en-IN")}` : `${total.toLocaleString("en-IN")} ${total === 1 ? "item" : "items"}`}
          {items !== null && (activeCount > 0 || searching) && catTotal !== total ? ` · ${catTotal.toLocaleString("en-IN")} in total` : ""}
          {activeCount > 0 && <> · <button type="button" onClick={() => setFlt({})} style={{ border: "none", background: "none", padding: 0, cursor: "pointer", fontFamily: "var(--font-body)", fontSize: 12, fontWeight: 600, color: "var(--stamp-red-ink)" }}>Clear filters</button></>}
        </div>
        <SortDropdown value={sort} options={SORTS} onChange={(v) => setSort(v as SortId)} />
      </div>

      {items !== null && items.length === 0 && (
        <div style={{ padding: "22px 24px 26px", textAlign: "center" }}>
          <div style={{ fontSize: 13.5, color: "var(--ink-faint)" }}>{searching ? "No matches in this category." : "No items match these filters."}</div>
          {searching && elsewhereList.length > 0 && (
            <div style={{ display: "flex", gap: 6, justifyContent: "center", flexWrap: "wrap", marginTop: 12 }}>
              {elsewhereList.map((k) => <button key={k.id} type="button" onClick={() => setCat(k.id)} style={{ ...chip(false), color: "var(--ink)", borderRadius: 9 }}>{k.n} in {k.label} →</button>)}
            </div>
          )}
          {activeCount > 0 && <button type="button" onClick={() => setFlt({})} style={{ ...chip(false), borderRadius: 9, margin: "12px auto 0" }}>Clear filters</button>}
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-3" style={{ padding: "0 16px 8px", gap: 10 }}>
        {items === null
          ? Array.from({ length: 6 }).map((_, i) => <div key={i} style={{ borderRadius: 16, background: "var(--slate-100)", aspectRatio: "1/1.32" }} />)
          : items.map((it) => <DbTile key={it.sku} item={it} onWishlist={() => toggleWishlist(it)} onQuickAdd={() => quickAdd(it)} />)}
      </div>

      {items !== null && total > shown && (
        <div style={{ padding: "4px 16px 8px" }}>
          <button type="button" onClick={showMore} disabled={loadingMore} style={{ width: "100%", height: 44, borderRadius: 12, cursor: "pointer", border: "1px solid var(--border-strong)", background: "var(--paper-soft)", fontFamily: "var(--font-body)", fontSize: 13.5, fontWeight: 600, color: "var(--ink)" }}>
            {loadingMore ? "Loading…" : `Show ${Math.min(PAGE_SIZE, total - shown)} more`}
          </button>
        </div>
      )}

      <div style={{ margin: "10px 16px 24px", padding: "16px 16px 15px", borderRadius: 14, border: "1px dashed var(--border-strong)", background: "var(--paper-soft)", textAlign: "center" }}>
        <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 14.5, letterSpacing: "-0.01em" }}>Can&rsquo;t find what you&rsquo;re looking for?</div>
        <div style={{ fontSize: 12.5, color: "var(--ink-faint)", marginTop: 4, lineHeight: 1.45 }}>Add it to the database and earn XP once it&rsquo;s reviewed.</div>
        <button type="button" onClick={() => router.push("/add/database")} style={{ display: "inline-flex", alignItems: "center", gap: 6, height: 38, padding: "0 16px", marginTop: 12, borderRadius: 10, border: "none", background: "var(--stamp-red)", cursor: "pointer", fontFamily: "var(--font-body)", fontSize: 13, fontWeight: 700, color: "#fff", letterSpacing: "-0.01em" }}>
          <Plus size={15} strokeWidth={2.4} />Add an item
        </button>
      </div>

      {sheet && cat && (
        <FilterSheet
          fields={fields} value={value} defaults={defaults} focus={sheet} subtitle={catDef?.label}
          noun={["item", "items"]}
          countFor={(d) => api.get<{ total: number }>(`/catalogue/browse?${query(1, 1, d)}`).then((r) => r?.total ?? 0)}
          onApply={(v) => { setFlt(v); setSheet(null); }}
          onClose={() => setSheet(null)}
        />
      )}
      {infoOpen && <DbInfoSheet onClose={() => setInfoOpen(false)} />}
    </div>
  );
}

/** Reviewed by Scorred = the seal; Pending review = a clock (v9 ReviewIcon). */
function ReviewMark({ reviewed, size = 16 }: { reviewed: boolean; size?: number }) {
  return reviewed ? (
    <span title="Reviewed by Scorred" aria-label="Reviewed by Scorred" style={{ width: size, height: size, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
      <SealMark size={size} />
    </span>
  ) : (
    <span title="Pending review" aria-label="Pending review" style={{ width: size, height: size, borderRadius: 999, flexShrink: 0, background: "var(--bone-deep)", border: "1px solid var(--border-strong)", color: "var(--ink-faint)", display: "flex", alignItems: "center", justifyContent: "center" }}>
      <Clock size={Math.round(size * 0.62)} strokeWidth={2.4} />
    </span>
  );
}

function DbTile({ item, onWishlist, onQuickAdd }: { item: DbItem; onWishlist: () => void; onQuickAdd: () => void }) {
  const owned = OWNS(item.viewer_status);
  const wishlisted = item.viewer_status === "wishlist";
  return (
    <div style={{ background: "var(--paper-soft)", border: "1px solid var(--border)", borderRadius: 16, overflow: "hidden", display: "flex", flexDirection: "column" }}>
      <div style={{ position: "relative" }}>
        <Link href={`/db/${encodeURIComponent(item.sku)}`} aria-label={item.title} style={{ display: "block" }}>
          <ProductPhoto tone={toneOf(item.sku)} src={item.thumbnail_url} ratio="1/1" rounded={0} />
        </Link>
        <button type="button" onClick={onWishlist} aria-label={wishlisted ? "Remove from wishlist" : "Add to wishlist"}
          style={{ position: "absolute", top: 8, right: 8, width: 30, height: 30, borderRadius: 999, border: "none", cursor: "pointer", background: "rgba(255,255,255,0.92)", backdropFilter: "blur(2px)", display: "flex", alignItems: "center", justifyContent: "center", boxShadow: "0 1px 4px rgba(0,0,0,0.18)" }}>
          <Star size={16} fill={wishlisted ? "var(--stamp-red)" : "none"} strokeWidth={1.9} style={{ color: wishlisted ? "var(--stamp-red-ink)" : "var(--ink-mute)" }} />
        </button>
        {/* v9 [5]: labelled pills — green "Owned" opens the item, red "Add" quick-adds. */}
        <button type="button" onClick={onQuickAdd} aria-label={owned ? "Owned · open item" : "Add to collection"}
          style={{ position: "absolute", bottom: 8, right: 8, height: 30, padding: "0 10px 0 8px", borderRadius: 999, border: "none", cursor: "pointer",
            background: owned ? "var(--forest)" : "var(--stamp-red)", color: "#fff", boxShadow: "0 2px 6px rgba(0,0,0,0.25)",
            display: "flex", alignItems: "center", justifyContent: "center", gap: 4, fontFamily: "var(--font-body)", fontSize: 12.5, fontWeight: 700, whiteSpace: "nowrap" }}>
          {owned ? <><Check size={15} strokeWidth={3} />Owned</> : <><PlusCircle size={15} />Add</>}
        </button>
      </div>
      <Link href={`/db/${encodeURIComponent(item.sku)}`} style={{ textDecoration: "none", color: "inherit" }}>
        <div style={{ padding: "9px 10px 11px", display: "flex", alignItems: "flex-end", gap: 6 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 12.5, fontWeight: 600, lineHeight: 1.3, color: "var(--ink)", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{item.title}</div>
            <div style={{ fontSize: 10.5, color: "var(--ink-faint)", fontFamily: "var(--font-mono)", marginTop: 3, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.brand}</div>
          </div>
          <ReviewMark reviewed={item.reviewed} />
        </div>
      </Link>
    </div>
  );
}

/** v9 DbInfoSheet — how the database works + a key to the marks on each card. */
function DbInfoSheet({ onClose }: { onClose: () => void }) {
  const pts: [React.ReactNode, string, string][] = [
    [<Plus key="a" size={15} />, "Anyone can add an item", "New entries show as Pending review and can be used straight away."],
    [<SlidersHorizontal key="b" size={15} />, "Anyone can improve an entry", "Fix details, add photos or missing info. Every change is reviewed."],
    [<SealMark key="c" size={16} />, "Scorred reviews everything", "Reviewed entries carry the Scorred seal."],
    [<Star key="d" size={15} />, "Credit and XP", "Accepted entries earn +50 XP, accepted contributions +10 XP (+15 on a reviewed entry)."],
    [<X key="e" size={15} />, "Your entry, your call", "You can edit or delete your own entry until it’s reviewed or others start using it."],
  ];
  const pill = (bg: string, icon: React.ReactNode, label: string) => (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 3, height: 22, padding: "0 8px 0 6px", borderRadius: 999, color: "#fff", fontSize: 11, fontWeight: 700, background: bg }}>{icon}{label}</span>
  );
  const key: [React.ReactNode, string][] = [
    [pill("var(--forest)", <Check size={12} strokeWidth={3} />, "Owned"), "In your collection"],
    [pill("var(--stamp-red)", <PlusCircle size={12} />, "Add"), "Add to collection"],
    [<span key="s" style={{ width: 24, height: 24, borderRadius: 999, background: "var(--paper-soft)", border: "1px solid var(--border)", display: "inline-flex", alignItems: "center", justifyContent: "center" }}><Star size={13} style={{ color: "var(--ink-mute)" }} /></span>, "Add to wishlist"],
    [<ReviewMark key="r" reviewed size={20} />, "Reviewed by Scorred"],
    [<ReviewMark key="p" reviewed={false} size={20} />, "Pending review"],
  ];
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label="How the database works">
      <div onClick={onClose} style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,0.38)" }} />
      <div className="relative w-full sm:rounded-[20px]" style={{ maxWidth: 480, background: "var(--paper)", borderRadius: "20px 20px 0 0", padding: "8px 20px calc(34px + env(safe-area-inset-bottom))", boxShadow: "0 -4px 24px rgba(0,0,0,0.12)", maxHeight: "88%", overflowY: "auto" }}>
        <div style={{ width: 36, height: 4, borderRadius: 2, background: "var(--border-strong)", margin: "8px auto 16px" }} />
        <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 18, letterSpacing: "-0.02em" }}>How the database works</div>
        <div style={{ fontSize: 13, color: "var(--ink-faint)", marginTop: 4 }}>The collector-built database.</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 14, marginTop: 18 }}>
          {pts.map(([icon, t, d]) => (
            <div key={t} style={{ display: "flex", gap: 12 }}>
              <div style={{ width: 32, height: 32, borderRadius: 9, flexShrink: 0, background: "var(--paper-soft)", border: "1px solid var(--border)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--ink-mute)" }}>{icon}</div>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 14, fontWeight: 600, color: "var(--ink)" }}>{t}</div>
                <div style={{ fontSize: 12.5, color: "var(--ink-faint)", marginTop: 2, lineHeight: 1.45 }}>{d}</div>
              </div>
            </div>
          ))}
        </div>
        <div style={{ marginTop: 20, paddingTop: 16, borderTop: "1px solid var(--border)" }}>
          <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--ink-mute)" }}>On each card</div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px 12px", marginTop: 10 }}>
            {key.map(([mark, label]) => (
              <div key={label} style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                <span style={{ width: 62, flexShrink: 0, display: "flex", justifyContent: "center" }}>{mark}</span>
                <span style={{ fontSize: 12.5, color: "var(--ink-soft)", lineHeight: 1.3 }}>{label}</span>
              </div>
            ))}
          </div>
        </div>
        <Button variant="dark" size="block" style={{ marginTop: 22 }} onClick={onClose}>Got it</Button>
      </div>
    </div>
  );
}
