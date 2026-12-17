"use client";

/**
 * Item-page price strip — founder 2026-12-17, replaces v9's single "Avg price".
 * An average can be pushed up or down on purpose, so every collector's price is shown:
 *   "Most paid ₹X – ₹Y · N collectors"   (the middle half of prices)
 *   a bar with the middle half shaded and the median marked, one dot per collector,
 *   outliers greyed (never dropped).
 * One price per collector (latest copy), owners only, from the first price — no minimum.
 * With no owner prices yet it falls back to the entry's estimate ("Est. price").
 */

import { useEffect, useState } from "react";
import { api } from "@/lib/api";

interface Spread {
  count: number;
  median: number | null;
  low: number | null;
  high: number | null;
  min: number | null;
  max: number | null;
  prices: { value: number; outlier: boolean }[];
  est: number | null;
}

const inr = (paise: number) => `₹${Math.round(paise / 100).toLocaleString("en-IN")}`;

export function PriceSpread({ sku }: { sku: string }) {
  const [d, setD] = useState<Spread | null>(null);
  useEffect(() => {
    let live = true;
    api.get<Spread>(`/catalogue/${encodeURIComponent(sku)}/prices`).then((r) => { if (live) setD(r); }).catch(() => {});
    return () => { live = false; };
  }, [sku]);
  if (!d) return <div style={{ height: 64, marginBottom: 14 }} />;

  const mono: React.CSSProperties = { fontFamily: "var(--font-mono)", fontWeight: 700, color: "var(--ink)", letterSpacing: "-0.01em", fontFeatureSettings: '"tnum" 1' };
  if (d.count === 0) {
    return (
      <div style={{ display: "flex", alignItems: "baseline", flexWrap: "wrap", columnGap: 10, rowGap: 2, marginBottom: 14 }}>
        {d.est ? <span style={{ ...mono, fontSize: 22 }}>{inr(d.est)}</span> : <span style={{ fontSize: 14, fontWeight: 600, color: "var(--ink-mute)" }}>No price yet</span>}
        <span style={{ fontSize: 12.5, color: "var(--ink-faint)" }}>
          {d.est ? <><b style={{ fontWeight: 600, color: "var(--ink-soft)" }}>Est. price</b> · </> : null}no owner prices yet
        </span>
      </div>
    );
  }

  const lo = d.min!, hi = d.max!;
  const span = Math.max(1, hi - lo);
  const pos = (v: number) => (hi === lo ? 50 : ((v - lo) / span) * 100);
  const single = d.count === 1;
  return (
    <div style={{ marginBottom: 14 }}>
      <div style={{ display: "flex", alignItems: "baseline", flexWrap: "wrap", columnGap: 10, rowGap: 2 }}>
        <span style={{ ...mono, fontSize: 21 }}>
          {single || d.low === d.high ? inr(d.median!) : `${inr(d.low!)} – ${inr(d.high!)}`}
        </span>
        <span style={{ fontSize: 12.5, color: "var(--ink-faint)" }}>
          <b style={{ fontWeight: 600, color: "var(--ink-soft)" }}>{single ? "Paid" : "Most paid"}</b>
          {` · ${d.count.toLocaleString("en-IN")} collector${d.count === 1 ? "" : "s"}`}
        </span>
      </div>
      {/* The strip: full range, middle half shaded, median tick, one dot per collector. */}
      <div aria-hidden style={{ position: "relative", height: 26, marginTop: 10 }}>
        <div style={{ position: "absolute", left: 0, right: 0, top: 12, height: 2, borderRadius: 2, background: "var(--border)" }} />
        {!single && (
          <div style={{ position: "absolute", top: 8, height: 10, borderRadius: 5, background: "var(--stamp-red-soft)", left: `${pos(d.low!)}%`, width: `${Math.max(2, pos(d.high!) - pos(d.low!))}%` }} />
        )}
        {d.prices.map((p, i) => (
          <span key={i} title={inr(p.value)} style={{ position: "absolute", top: 9, width: 8, height: 8, marginLeft: -4, borderRadius: 999, left: `${pos(p.value)}%`,
            background: p.outlier ? "var(--ink-ghost)" : "var(--ink)", opacity: p.outlier ? 0.6 : 0.85, border: "1.5px solid var(--paper)" }} />
        ))}
        <span style={{ position: "absolute", top: 4, width: 2, height: 18, marginLeft: -1, borderRadius: 1, background: "var(--stamp-red)", left: `${pos(d.median!)}%` }} />
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", fontFamily: "var(--font-mono)", fontSize: 10.5, color: "var(--ink-faint)" }}>
        <span>{inr(lo)}</span>
        {!single && <span>middle {inr(d.median!)}</span>}
        <span>{inr(hi)}</span>
      </div>
      <div style={{ fontSize: 11, color: "var(--ink-faint)", marginTop: 4 }}>
        What owners paid, one price each. Greyed dots are far from the rest.
      </div>
    </div>
  );
}
