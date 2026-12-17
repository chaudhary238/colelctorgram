"use client";

/**
 * "What did you pay?" — v9 makes the paid price mandatory when you add a copy you own,
 * quick-add included (founder 2026-12-17). The quick-add buttons open this one-field
 * sheet instead of adding blind; the price stays private and counts (anonymously) toward
 * the item's price spread. Condition can still be added later (+20 XP).
 */

import { useState } from "react";
import { Button } from "@/components/ui";

export function PaidPriceSheet({ title, busy, onConfirm, onClose, cta = "Add to collection" }: {
  title: string;
  busy?: boolean;
  /** Paid price in RUPEES. */
  onConfirm: (rupees: number) => void;
  onClose: () => void;
  cta?: string;
}) {
  const [v, setV] = useState("");
  const n = Number(v);
  const ok = n > 0;
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label="What did you pay?">
      <div onClick={onClose} style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,0.4)" }} />
      <form
        onSubmit={(e) => { e.preventDefault(); if (ok && !busy) onConfirm(n); }}
        className="relative w-full sm:rounded-[20px]"
        style={{ maxWidth: 480, background: "var(--paper)", borderRadius: "20px 20px 0 0", padding: "10px 18px calc(22px + env(safe-area-inset-bottom))", boxShadow: "var(--shadow-4)" }}
      >
        <div style={{ width: 36, height: 4, borderRadius: 999, background: "var(--border-strong)", margin: "4px auto 14px" }} />
        <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 17 }}>What did you pay?</div>
        <div style={{ fontSize: 12.5, color: "var(--ink-faint)", marginTop: 3, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{title}</div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, height: 50, padding: "0 13px", marginTop: 14, borderRadius: 12, border: "1px solid var(--border-strong)", background: "var(--paper-soft)" }}>
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 18, color: "var(--ink-faint)" }}>₹</span>
          <input autoFocus value={v} onChange={(e) => setV(e.target.value.replace(/[^0-9]/g, ""))} inputMode="numeric" placeholder="0" aria-label="What you paid in rupees"
            style={{ flex: 1, minWidth: 0, border: "none", background: "transparent", outline: "none", fontFamily: "var(--font-mono)", fontWeight: 600, fontSize: 18, color: "var(--ink)" }} />
        </div>
        <div style={{ fontSize: 11.5, color: "var(--ink-faint)", marginTop: 8, lineHeight: 1.45 }}>
          Only you see this. It counts anonymously toward the item&rsquo;s price range.
        </div>
        <Button type="submit" variant="primary" size="block" disabled={!ok || busy} style={{ marginTop: 16, opacity: ok ? 1 : 0.55 }}>
          {busy ? "Adding…" : cta}
        </Button>
      </form>
    </div>
  );
}
