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
  // Hovered / tapped point: a dot index, or "median". Shows a price bubble above it.
  const [hover, setHover] = useState<number | "median" | null>(null);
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

  // Scale the bar to the regular prices so they spread across the width; outliers sit
  // in a short gutter at each end (past a dashed break) instead of squashing the rest.
  const inliers = d.prices.filter((p) => !p.outlier).map((p) => p.value);
  const lo = inliers.length ? Math.min(...inliers) : d.min!;
  const hi = inliers.length ? Math.max(...inliers) : d.max!;
  const lowOut = d.prices.some((p) => p.outlier && p.value < lo);
  const highOut = d.prices.some((p) => p.outlier && p.value > hi);
  const gL = lowOut ? 10 : 0, gR = highOut ? 10 : 0;
  const pos = (v: number) => {
    if (v < lo) return 2;
    if (v > hi) return 98;
    if (hi === lo) return 50;
    return gL + ((v - lo) / (hi - lo)) * (100 - gL - gR);
  };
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
      {/* The strip: full range, middle half shaded, median tick, one dot per collector.
          Hover (desktop) or tap (phone) a dot or the median line to see its price. */}
      <div style={{ position: "relative", height: 26, marginTop: 30 }} onMouseLeave={() => setHover(null)}>
        <div style={{ position: "absolute", left: `${gL}%`, right: `${gR}%`, top: 12, height: 2, borderRadius: 2, background: "var(--border)" }} />
        {lowOut && <div style={{ position: "absolute", left: 0, width: `${gL - 2}%`, top: 12, borderTop: "2px dashed var(--border)" }} />}
        {highOut && <div style={{ position: "absolute", right: 0, width: `${gR - 2}%`, top: 12, borderTop: "2px dashed var(--border)" }} />}
        {!single && (
          <div style={{ position: "absolute", top: 8, height: 10, borderRadius: 5, background: "var(--stamp-red-soft)", left: `${pos(d.low!)}%`, width: `${Math.max(2, pos(d.high!) - pos(d.low!))}%` }} />
        )}
        <button type="button" aria-label={`Middle price ${inr(d.median!)}`}
          onMouseEnter={() => setHover("median")} onFocus={() => setHover("median")} onBlur={() => setHover(null)}
          onClick={() => setHover((h) => (h === "median" ? null : "median"))}
          style={{ position: "absolute", top: 0, height: 26, width: 14, marginLeft: -7, left: `${pos(d.median!)}%`, padding: 0, border: "none", background: "none", cursor: "pointer", zIndex: 2 }}>
          <span style={{ position: "absolute", top: 4, left: 6, width: 2, height: 18, borderRadius: 1, background: "var(--stamp-red)" }} />
        </button>
        {d.prices.map((p, i) => {
          const on = hover === i;
          return (
            <button key={i} type="button" aria-label={`${inr(p.value)}${p.outlier ? ", far from the rest" : ""}`}
              onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}
              onClick={() => setHover((h) => (h === i ? null : i))}
              style={{ position: "absolute", top: 3, width: 20, height: 20, marginLeft: -10, left: `${pos(p.value)}%`, padding: 0, border: "none", background: "none", cursor: "pointer", zIndex: on ? 4 : 3, display: "flex", alignItems: "center", justifyContent: "center" }}>
              <span style={{ width: on ? 12 : 8, height: on ? 12 : 8, borderRadius: 999, transition: "all 120ms",
                background: p.outlier ? "var(--ink-ghost)" : on ? "var(--stamp-red)" : "var(--ink)", opacity: p.outlier && !on ? 0.6 : on ? 1 : 0.85, border: "1.5px solid var(--paper)" }} />
            </button>
          );
        })}
        {hover !== null && (() => {
          const v = hover === "median" ? d.median! : d.prices[hover].value;
          const label = hover === "median" ? `Middle · ${inr(v)}` : d.prices[hover].outlier ? `${inr(v)} · far from the rest` : inr(v);
          const x = pos(v);
          // Keep the bubble on screen at the ends of the strip.
          const shift = x < 12 ? "0%" : x > 88 ? "-100%" : "-50%";
          return (
            <div role="status" style={{ position: "absolute", bottom: 24, left: `${x}%`, transform: `translateX(${shift})`, zIndex: 5, pointerEvents: "none",
              background: "var(--ink)", color: "var(--paper)", borderRadius: 7, padding: "4px 8px", whiteSpace: "nowrap",
              fontFamily: "var(--font-mono)", fontSize: 12, fontWeight: 700, boxShadow: "var(--shadow-2)" }}>
              {label}
            </div>
          );
        })()}
      </div>
      {/* End labels line up with the regular-price range (outliers sit past it). */}
      <div style={{ display: "flex", justifyContent: "space-between", fontFamily: "var(--font-mono)", fontSize: 10.5, color: "var(--ink-faint)", paddingLeft: `${Math.max(0, gL - 4)}%`, paddingRight: `${Math.max(0, gR - 4)}%` }}>
        <span>{inr(lo)}</span>
        {!single && <span>middle {inr(d.median!)}</span>}
        <span>{inr(hi)}</span>
      </div>
      <div style={{ fontSize: 11, color: "var(--ink-faint)", marginTop: 4 }}>
        What owners paid, one price each. Hover or tap a dot to see its price; greyed dots are far from the rest.
      </div>
    </div>
  );
}
