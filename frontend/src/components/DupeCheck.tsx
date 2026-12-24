"use client";

/** "Is it one of these?" under Title on the add form: close matches already in the database. */
import { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import { api } from "@/lib/api";
import { ProductPhoto } from "@/components/ui";

interface Hit { sku: string; title: string; brand: string; scale: string | null; thumbnail_url: string | null; score: number | null }

const squash = (s: string) => s.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "");
/** "goku ultra" is close to a long title that contains both words, though the score is low. */
const hasEveryWord = (title: string, q: string) => q.split(/\s+/).every((w) => squash(title).includes(squash(w)));

export function DupeCheck({ title, onOpen, onNone }: { title: string; onOpen: (sku: string) => void; onNone: () => void }) {
  const q = title.trim();
  const [found, setFound] = useState<{ q: string; hits: Hit[] }>({ q: "", hits: [] });
  useEffect(() => {
    if (q.length < 3) return;
    let alive = true;
    const t = setTimeout(() => {
      api.get<{ hits: Hit[] }>(`/catalogue/search?limit=10&q=${encodeURIComponent(q)}`)
        .then((r) => { if (alive) setFound({ q, hits: r.hits.filter((h) => (h.score ?? 0) >= 0.35 || hasEveryWord(h.title, q)).slice(0, 3) }); })
        .catch(() => { /* the server still checks for duplicates on submit */ });
    }, 400);
    return () => { alive = false; clearTimeout(t); };
  }, [q]);

  if (q.length < 3 || !found.hits.length) return null;
  return (
    <div style={{ marginTop: 10, borderRadius: 12, border: "1px solid var(--border-strong)", background: "var(--paper)", overflow: "hidden" }}>
      <div style={{ padding: "12px 13px" }}>
        <div style={{ fontSize: 14.5, fontWeight: 700 }}>Is it one of these?</div>
        <div style={{ fontSize: 12.5, color: "var(--ink-mute)", marginTop: 1 }}>Already in the database. Tap to open.</div>
      </div>
      {found.hits.map((h) => (
        <button key={h.sku} type="button" onClick={() => onOpen(h.sku)}
          style={{ display: "flex", alignItems: "center", gap: 12, width: "100%", padding: "10px 13px", border: "none", borderTop: "1px solid var(--border)", background: "none", cursor: "pointer", textAlign: "left", fontFamily: "var(--font-body)", color: "var(--ink)" }}>
          <span style={{ width: 44, flexShrink: 0 }}><ProductPhoto tone="ink" src={h.thumbnail_url ?? undefined} ratio="1/1" rounded={9} /></span>
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: "block", fontSize: 14, fontWeight: 600, lineHeight: 1.3 }}>{h.title}</span>
            <span style={{ display: "block", fontSize: 12.5, color: "var(--ink-mute)", marginTop: 2 }}>{[h.brand, h.scale].filter((x) => x && x !== "—").join(" · ")}</span>
          </span>
          <ChevronRight size={16} style={{ color: "var(--ink-faint)", flexShrink: 0 }} />
        </button>
      ))}
      <button type="button" onClick={onNone} style={{ width: "100%", height: 46, border: "none", borderTop: "1px solid var(--border)", background: "none", cursor: "pointer", fontFamily: "var(--font-body)", fontSize: 14, fontWeight: 600, color: "var(--stamp-red-ink)" }}>
        None of these, keep adding
      </button>
    </div>
  );
}
