"use client";

// "Tag item" — link a post to a Scorred database entry. Shared by Create Post and
// Edit post. Founder QA 2026-12-21: the list scrolls and "Show more" loads the
// next page (it used to stop at the first 6 matches). Search is the server's word
// search, so "spiderman" finds "Spider-Man".

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Search, X } from "lucide-react";
import { api } from "@/lib/api";
import { refTone } from "@/components/cards";
import { Button, ProductPhoto } from "@/components/ui";

export interface CatalogueHit {
  sku: string; title: string; brand: string; category?: string;
  thumbnail_url?: string | null;
  pending?: boolean; is_verified?: boolean;
}

const PAGE = 20;

export function ItemTagPicker({ onPick, addNewHref = "/add/catalogue" }: {
  onPick: (h: CatalogueHit) => void;
  addNewHref?: string | null;
}) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<CatalogueHit[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const deb = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seq = useRef(0); // drops answers to queries the user has already typed past

  const url = (query: string, p: number) =>
    `/catalogue/search?q=${encodeURIComponent(query)}&limit=${PAGE}&page=${p}`;

  // Debounced first page (280ms, min 3 chars) — same rhythm as the add form.
  useEffect(() => {
    if (deb.current) clearTimeout(deb.current);
    const query = q.trim();
    deb.current = setTimeout(async () => {
      const mine = ++seq.current;
      if (query.length < 3) { setHits([]); setHasMore(false); setLoading(false); return; }
      setLoading(true);
      try {
        const data = await api.get<{ hits: CatalogueHit[]; has_more?: boolean }>(url(query, 1));
        if (mine !== seq.current) return;
        setHits(data.hits); setPage(1); setHasMore(!!data.has_more);
      } catch {
        if (mine === seq.current) { setHits([]); setHasMore(false); }
      } finally {
        if (mine === seq.current) setLoading(false);
      }
    }, 280);
    return () => { if (deb.current) clearTimeout(deb.current); };
  }, [q]);

  async function more() {
    const mine = seq.current;
    setLoadingMore(true);
    try {
      const data = await api.get<{ hits: CatalogueHit[]; has_more?: boolean }>(url(q.trim(), page + 1));
      if (mine !== seq.current) return;
      setHits((hs) => [...hs, ...data.hits.filter((h) => !hs.some((x) => x.sku === h.sku))]);
      setPage((p) => p + 1); setHasMore(!!data.has_more);
    } catch { /* keep what's shown; the button stays for a retry */ } finally {
      setLoadingMore(false);
    }
  }

  const query = q.trim();
  return (
    <div style={{ marginTop: 8, border: "1px solid var(--border-strong)", borderRadius: 12, background: "var(--paper-soft)", overflow: "hidden" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, height: 40, padding: "0 12px", borderBottom: "1px solid var(--border)" }}>
        <Search size={15} style={{ color: "var(--ink-faint)", flexShrink: 0 }} />
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search the Scorred database…"
          aria-label="Search the Scorred database"
          style={{ flex: 1, minWidth: 0, border: "none", background: "transparent", outline: "none", fontFamily: "var(--font-body)", fontSize: 13.5, color: "var(--ink)" }}
        />
        {q && (
          <button type="button" onClick={() => setQ("")} aria-label="Clear search"
            style={{ width: 24, height: 24, border: "none", background: "transparent", color: "var(--ink-faint)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <X size={14} />
          </button>
        )}
      </div>
      {hits.length > 0 && (
        <div style={{ maxHeight: 320, overflowY: "auto", overscrollBehavior: "contain" }}>
          {hits.map((h, i) => (
            <button
              key={h.sku}
              type="button"
              onClick={() => onPick(h)}
              style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", textAlign: "left", padding: "8px 12px", border: "none", borderTop: i > 0 ? "1px solid var(--border)" : "none", background: "transparent", cursor: "pointer", fontFamily: "var(--font-body)" }}
            >
              <div style={{ width: 34, height: 34, flexShrink: 0 }}>
                <ProductPhoto tone={refTone(h.sku)} src={h.thumbnail_url} ratio="1/1" rounded={8} />
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: "var(--ink)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{h.title}</div>
                <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 1 }}>
                  <span style={{ fontSize: 11.5, color: "var(--ink-faint)" }}>{h.brand}</span>
                  {h.pending && <span style={{ fontSize: 10, fontWeight: 700, color: "var(--grail-gold-deep)" }}>Pending verification</span>}
                </div>
              </div>
            </button>
          ))}
          {hasMore && (
            <button type="button" onClick={more} disabled={loadingMore}
              style={{ width: "100%", height: 40, border: "none", borderTop: "1px solid var(--border)", background: "transparent", color: "var(--ink)", fontFamily: "var(--font-body)", fontWeight: 600, fontSize: 13, cursor: loadingMore ? "default" : "pointer" }}>
              {loadingMore ? "Loading…" : "Show more"}
            </button>
          )}
        </div>
      )}
      {query.length >= 3 && !loading && hits.length === 0 && (
        <div style={{ padding: 12, display: "flex", alignItems: "center", gap: 8, justifyContent: "space-between" }}>
          <span style={{ fontSize: 12.5, color: "var(--ink-faint)" }}>Not in the database yet.</span>
          {addNewHref && <Button size="sm" variant="secondary" onClick={() => router.push(addNewHref)}>Add a new item</Button>}
        </div>
      )}
      {(loading || query.length < 3) && hits.length === 0 && (
        <div style={{ padding: 12, fontSize: 12.5, color: "var(--ink-faint)" }}>
          {loading ? "Searching…" : "Type at least 3 characters to search."}
        </div>
      )}
    </div>
  );
}

/** The picked state — the tagged entry with a remove button. */
export function TaggedItemCard({ item, onRemove }: { item: CatalogueHit; onRemove: () => void }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 8, padding: 9, borderRadius: 12, border: "1px solid var(--border-strong)", background: "var(--paper-soft)" }}>
      <div style={{ width: 42, height: 42, flexShrink: 0 }}>
        <ProductPhoto tone={refTone(item.sku)} src={item.thumbnail_url} ratio="1/1" rounded={9} />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.05em", textTransform: "uppercase", color: "var(--ink-faint)" }}>Tagged from DB</div>
        <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--ink)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.title}</div>
        <div style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--ink-faint)" }}>{item.brand}</div>
      </div>
      <button type="button" onClick={onRemove} aria-label="Remove tagged item" style={{ width: 28, height: 28, borderRadius: 9, border: "1px solid var(--border)", background: "transparent", color: "var(--ink-faint)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
        <X size={14} />
      </button>
    </div>
  );
}
