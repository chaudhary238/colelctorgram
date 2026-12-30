"use client";

/** Scan tokens: one balance shared by every place that shows it (My Space, menu, Add to
 *  database, scan page, /tokens). A page that changes the balance calls setTokens. */
import { useEffect, useState } from "react";
import { api } from "@/lib/api";

export interface TokenBalance {
  balance: number;
  /** "9/10" while on the free tokens; null (plain count) once any were bought. */
  of: number | null;
}
export interface Tokens extends TokenBalance {
  scan_enabled: boolean; scan_busy?: boolean;
  buy_enabled: boolean;
  /** Example scan results / pretend payments: development, and admins until the keys are set. */
  demo: boolean;
  buy_demo: boolean;
  free_fails_left: number;
  packs: { id: string; tokens: number; amount: number }[]; // amount in paise
}

const EVENT = "ch:tokens";
// Last known balance, so going between pages doesn't blank it. Signing out reloads the app,
// which clears it.
let last: Tokens | null = null;

export function setTokens(change: Partial<Tokens>) {
  if (last) last = { ...last, ...change };
  window.dispatchEvent(new CustomEvent(EVENT, { detail: change }));
}

export const tokenCount = (t: TokenBalance) => (t.of ? `${t.balance}/${t.of}` : String(t.balance));

/** null while loading or if the balance can't be read (the caller then shows nothing). */
export function useTokens(on = true): { tokens: Tokens | null; failed: boolean } {
  const [tokens, set] = useState<Tokens | null>(last);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!on) return;
    let alive = true;
    api.get<Tokens>("/tokens").then((t) => { last = t; if (alive) set(t); }).catch(() => { if (alive) setFailed(true); });
    const onChange = (e: Event) => set((t) => (t ? { ...t, ...(e as CustomEvent<Partial<Tokens>>).detail } : t));
    window.addEventListener(EVENT, onChange);
    return () => { alive = false; window.removeEventListener(EVENT, onChange); };
  }, [on]);
  return { tokens, failed };
}

/** What POST /scans and GET /scans/{id} return. */
export interface ScanResult extends TokenBalance {
  id: string;
  status: "processing" | "new" | "match" | "unidentified" | "failed";
  charged: boolean;
  photo_url: string;
  error: string | null;
  result: { title: string; category: string; attrs: Record<string, string>; description?: string; searched?: boolean } | null;
  match: { sku: string; title: string; brand: string; scale: string | null; thumbnail_url: string | null; owners_count: number } | null;
  free_fails_left: number;
}
