"use client";

import Link from "next/link";
import { Sparkle } from "lucide-react";
import { tokenCount, useTokens, type TokenBalance } from "@/lib/tokens";

/** "✦ 9/10 tokens left" — white on light screens, glass on the camera, amber at zero. */
export function TokenPill({ t, dark = false }: { t: TokenBalance; dark?: boolean }) {
  const out = t.balance <= 0;
  return (
    <span style={{
      display: "inline-flex", alignItems: "center", gap: 6, height: 28, padding: "0 11px 0 9px", borderRadius: 999, whiteSpace: "nowrap", lineHeight: 1,
      fontSize: 12.5, fontWeight: 600,
      background: dark ? "rgba(255,255,255,0.16)" : out ? "var(--grail-gold-soft)" : "var(--paper)",
      border: `1px solid ${dark ? "rgba(255,255,255,0.28)" : out ? "var(--grail-gold)" : "var(--border-strong)"}`,
      color: dark ? "var(--paper)" : "var(--ink)",
    }}>
      <Sparkle size={14} strokeWidth={1.75} />
      <span><span style={{ fontFamily: "var(--font-mono)", fontWeight: 700 }}>{tokenCount(t)}</span> {t.balance === 1 && !t.of ? "token" : "tokens"} left</span>
    </span>
  );
}

/** My Space, under the rank row: your balance and the way to buy more. Only you see it. */
export function TokenCard() {
  const { tokens } = useTokens();
  if (!tokens) return null;
  return (
    <Link href="/tokens" aria-label={`AI tokens, ${tokens.balance} left. Buy more`}
      style={{ marginTop: 8, display: "flex", alignItems: "center", gap: 10, width: "100%", boxSizing: "border-box", padding: "9px 9px 9px 12px", borderRadius: 14, border: "1px solid var(--border-strong)", background: "var(--paper-soft)", textDecoration: "none", color: "var(--ink)" }}>
      <span style={{ width: 28, height: 28, borderRadius: 9, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", background: "var(--stamp-red-soft)", color: "var(--stamp-red-ink)" }}>
        <Sparkle size={16} strokeWidth={1.9} />
      </span>
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: "block", fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 14, lineHeight: 1.2 }}>AI tokens</span>
        <span style={{ display: "block", fontSize: 12, color: tokens.balance ? "var(--ink-mute)" : "var(--stamp-red-ink)", marginTop: 1 }}>
          <span style={{ fontFamily: "var(--font-mono)", fontWeight: 700 }}>{tokenCount(tokens)}</span> left
        </span>
      </span>
      <span style={{ display: "inline-flex", alignItems: "center", height: 34, padding: "0 15px", borderRadius: 10, background: "var(--stamp-red)", color: "var(--paper)", fontSize: 13, fontWeight: 700, flexShrink: 0 }}>Buy</span>
    </Link>
  );
}
