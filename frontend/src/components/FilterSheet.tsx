"use client";

/**
 * Shared filter sheet — port of design_v9 FilterSheet.jsx (founder 2026-12-17: adopt v9
 * fully — multi-select, sliders icon, one sheet everywhere; reverses DV8-11 single-select).
 *
 * One row per filter (label · current picks · ›); tap a row to drill into a checklist
 * (search box when it has more than 10 options). Switches sit on top. Footer is a live
 * "Show N results" when the caller can count, else "Apply filters". Applied filters show
 * as removable red tags under the search bar (AppliedFilterTags); tapping a tag reopens
 * the sheet on that filter. Sort is NOT in the sheet — it's the SortDropdown on the
 * results row (except Community, which has no results row).
 *
 * Web adaptation: bottom sheet below `sm`, centred 480px card above it (same shell the
 * per-screen sheets used).
 */

import { useEffect, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, ChevronDown, Search, X } from "lucide-react";
import { Button } from "@/components/ui";
import { ADD_CATEGORIES } from "@/lib/catalog";

export type FsOption = { id: string; label: string };
export type FsRange = { min: string; max: string };
export type FsValue = string[] | string | boolean | FsRange | null | undefined;
export type FsValues = Record<string, FsValue>;

export type FsField = {
  id: string;
  label: string;
  type: "toggle" | "multi" | "single" | "range";
  options?: FsOption[];
  /** Options that depend on other picks (e.g. Condition depends on Category). */
  optionsFor?: (draft: FsValues) => FsOption[];
  /** When it returns a string the row is disabled and shows that note instead. */
  disabledNote?: (draft: FsValues) => string | null;
  /** Range with only an upper bound ("Max budget"). */
  maxOnly?: boolean;
  /** Field only applies in some cases (v9 Database: Grade for Gunpla, Set once one Game
      is picked). Hidden fields drop out of the sheet and their picks are cleared. */
  showIf?: (draft: FsValues) => boolean;
};

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const optsOf = (f: FsField, draft: FsValues) => (f.optionsFor ? f.optionsFor(draft) : f.options) ?? [];
const money = (n: string) => "₹" + Number(n).toLocaleString("en-IN");

function summary(f: FsField, v: FsValue, draft: FsValues): string {
  if (f.type === "multi") {
    const opts = optsOf(f, draft);
    const l = ((v as string[]) ?? []).map((id) => (opts.find((o) => o.id === id) ?? { label: id }).label);
    return l.length === 0 ? "Any" : l.length <= 2 ? l.join(", ") : `${l[0]} +${l.length - 1}`;
  }
  if (f.type === "single") return f.options?.find((o) => o.id === v)?.label ?? "Any";
  if (f.type === "range") {
    const { min = "", max = "" } = (v as FsRange) ?? {};
    if (!min && !max) return "Any";
    return min && max ? `${money(min)} – ${money(max)}` : min ? `From ${money(min)}` : `Up to ${money(max)}`;
  }
  return "";
}

/** How many fields differ from their defaults — the red count on the filter trigger. */
export function fsActiveCount(fields: FsField[], value: FsValues, defaults: FsValues) {
  return fields.filter((f) => !same(value[f.id], defaults[f.id])).length;
}

/** Drop multi picks that are no longer valid options (e.g. conditions after a category change). */
export function fsPrune(fields: FsField[], d: FsValues): FsValues {
  const n = { ...d };
  for (const f of fields) {
    if (f.showIf && !f.showIf(n)) { n[f.id] = f.type === "multi" ? [] : n[f.id]; continue; }
    if (f.type === "multi" && f.optionsFor) {
      const ok = new Set(optsOf(f, n).map((o) => o.id));
      n[f.id] = ((n[f.id] as string[]) ?? []).filter((x) => ok.has(x));
    }
  }
  return n;
}

/** The 5 collectible categories as filter options — full names (v9 CAT_FILTER_OPTS). */
export const CAT_FILTER_OPTS: FsOption[] = ADD_CATEGORIES.map((c) => ({ id: c.id, label: c.label }));

function FsCheck({ on, round }: { on: boolean; round?: boolean }) {
  return (
    <span style={{ width: 22, height: 22, borderRadius: round ? 999 : 6, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center",
      border: on ? "none" : "1.5px solid var(--border-strong)", background: on ? "var(--stamp-red)" : "var(--paper)", color: "#fff" }}>
      {on && (round ? <span style={{ width: 8, height: 8, borderRadius: 999, background: "#fff" }} /> : <Check size={14} strokeWidth={3} />)}
    </span>
  );
}

function FsToggle({ on }: { on: boolean }) {
  return (
    <span style={{ width: 42, height: 26, borderRadius: 999, flexShrink: 0, position: "relative", background: on ? "var(--stamp-red)" : "var(--border-strong)", transition: "background 140ms" }}>
      <span style={{ position: "absolute", top: 3, left: on ? 19 : 3, width: 20, height: 20, borderRadius: "50%", background: "#fff", boxShadow: "0 1px 3px rgba(0,0,0,0.2)", transition: "left 140ms" }} />
    </span>
  );
}

const rowStyle: React.CSSProperties = {
  display: "flex", alignItems: "center", gap: 12, width: "100%", minHeight: 52, padding: "0 18px", border: "none",
  borderBottom: "1px solid var(--border)", background: "none", cursor: "pointer", textAlign: "left", fontFamily: "var(--font-body)",
};

function MoneyInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 6, height: 46, padding: "0 12px", borderRadius: 11, border: "1px solid var(--border-strong)", background: "var(--paper-soft)" }}>
      <span style={{ fontFamily: "var(--font-mono)", fontSize: 14, color: "var(--ink-faint)" }}>₹</span>
      <input value={value} onChange={(e) => onChange(e.target.value.replace(/[^0-9]/g, ""))} inputMode="numeric" placeholder={placeholder} aria-label={placeholder}
        style={{ flex: 1, minWidth: 0, border: "none", background: "transparent", outline: "none", fontFamily: "var(--font-mono)", fontWeight: 600, fontSize: 15, color: "var(--ink)" }} />
    </div>
  );
}

export function FilterSheet({
  fields, value, defaults, focus, subtitle, countFor, noun = ["result", "results"], onApply, onClose,
}: {
  fields: FsField[];
  value: FsValues;
  defaults: FsValues;
  /** Open straight on one field ("all" or omitted = the overview). */
  focus?: string | null;
  subtitle?: string;
  /** Live result count for a draft — sync, or async (server count). null hides the number. */
  countFor?: (draft: FsValues) => number | null | Promise<number | null>;
  noun?: [string, string];
  onApply: (v: FsValues) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<FsValues>(value);
  const [drillId, setDrillId] = useState<string | null>(focus && focus !== "all" ? focus : null);
  const [optQ, setOptQ] = useState("");
  const [n, setN] = useState<number | null>(null);
  const drill = drillId ? fields.find((f) => f.id === drillId) ?? null : null;
  const set = (id: string, v: FsValue) => setDraft((d) => ({ ...d, [id]: v }));
  const pruned = fsPrune(fields, draft);
  const prunedKey = JSON.stringify(pruned);
  const shown = fields.filter((f) => !f.showIf || f.showIf(draft));
  const toggles = shown.filter((f) => f.type === "toggle");
  const rows = shown.filter((f) => f.type !== "toggle");
  const back = () => { setDrillId(null); setOptQ(""); };

  // Live count — debounced so typing a price doesn't fire a request per keystroke. Callers
  // pass countFor inline, so it's read through a ref: only the draft re-triggers a count.
  const countRef = useRef(countFor);
  useEffect(() => { countRef.current = countFor; });
  const counting = !!countFor;
  useEffect(() => {
    if (!counting) return;
    let live = true;
    const t = setTimeout(() => {
      const fn = countRef.current;
      if (!fn) return;
      Promise.resolve(fn(JSON.parse(prunedKey) as FsValues)).then((c) => { if (live) setN(c); }).catch(() => { if (live) setN(null); });
    }, 200);
    return () => { live = false; clearTimeout(t); };
  }, [prunedKey, counting]);

  // Esc closes (desktop).
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") closeRef.current(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  let body: React.ReactNode = null;
  if (!drill) {
    body = <>
      {toggles.map((f) => (
        <button key={f.id} type="button" role="switch" aria-checked={!!draft[f.id]} onClick={() => set(f.id, !draft[f.id])} style={rowStyle}>
          <span style={{ flex: 1, fontSize: 14.5, fontWeight: 500, color: "var(--ink)" }}>{f.label}</span>
          <FsToggle on={!!draft[f.id]} />
        </button>
      ))}
      {toggles.length > 0 && rows.length > 0 && <div style={{ height: 8, background: "var(--paper-soft)", borderBottom: "1px solid var(--border)" }} />}
      {rows.map((f) => {
        const note = f.disabledNote?.(draft) ?? null;
        const on = !same(pruned[f.id], defaults[f.id]);
        return (
          <button key={f.id} type="button" onClick={() => !note && setDrillId(f.id)} aria-disabled={!!note} style={{ ...rowStyle, cursor: note ? "default" : "pointer" }}>
            <span style={{ fontSize: 14.5, fontWeight: 500, color: note ? "var(--ink-faint)" : "var(--ink)", flexShrink: 0 }}>{f.label}</span>
            <span style={{ flex: 1, minWidth: 0, textAlign: "right", fontSize: note ? 12 : 13, fontWeight: on ? 600 : 400, color: on ? "var(--stamp-red-ink)" : "var(--ink-faint)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {note || summary(f, pruned[f.id], draft)}
            </span>
            {!note && <ChevronRight size={16} style={{ color: "var(--ink-faint)", flexShrink: 0 }} />}
          </button>
        );
      })}
    </>;
  } else if (drill.type === "multi") {
    const all = optsOf(drill, draft);
    const q = optQ.trim().toLowerCase();
    const opts = all.filter((o) => !q || o.label.toLowerCase().includes(q));
    const picks = (draft[drill.id] as string[]) ?? [];
    body = <>
      {all.length > 10 && (
        <div style={{ padding: "12px 18px 6px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, height: 40, padding: "0 12px", borderRadius: 10, border: "1px solid var(--border-strong)", background: "var(--paper-soft)" }}>
            <Search size={16} style={{ color: "var(--ink-faint)" }} />
            <input value={optQ} onChange={(e) => setOptQ(e.target.value)} placeholder={`Search ${drill.label.toLowerCase()}`} style={{ flex: 1, minWidth: 0, border: "none", background: "transparent", outline: "none", fontFamily: "var(--font-body)", fontSize: 14, color: "var(--ink)" }} />
          </div>
        </div>
      )}
      {opts.map((o) => {
        const on = picks.includes(o.id);
        return (
          <button key={o.id} type="button" role="checkbox" aria-checked={on} onClick={() => set(drill.id, on ? picks.filter((x) => x !== o.id) : [...picks, o.id])} style={rowStyle}>
            <FsCheck on={on} />
            <span style={{ flex: 1, fontSize: 14.5, color: "var(--ink)", fontWeight: on ? 600 : 400 }}>{o.label}</span>
          </button>
        );
      })}
      {opts.length === 0 && <div style={{ padding: "24px 18px", fontSize: 13, color: "var(--ink-faint)", textAlign: "center" }}>No {drill.label.toLowerCase()} matches &ldquo;{optQ}&rdquo;.</div>}
    </>;
  } else if (drill.type === "single") {
    body = (drill.options ?? []).map((o) => (
      <button key={o.id} type="button" role="radio" aria-checked={draft[drill.id] === o.id} onClick={() => set(drill.id, o.id)} style={rowStyle}>
        <FsCheck on={draft[drill.id] === o.id} round />
        <span style={{ flex: 1, fontSize: 14.5, color: "var(--ink)", fontWeight: draft[drill.id] === o.id ? 600 : 400 }}>{o.label}</span>
      </button>
    ));
  } else if (drill.type === "range") {
    const v = (draft[drill.id] as FsRange) ?? { min: "", max: "" };
    body = (
      <div style={{ padding: 18, display: "flex", alignItems: "center", gap: 8 }}>
        {!drill.maxOnly && <><MoneyInput value={v.min} onChange={(x) => set(drill.id, { ...v, min: x })} placeholder="From" /><span style={{ color: "var(--ink-faint)", fontSize: 13 }}>–</span></>}
        <MoneyInput value={v.max} onChange={(x) => set(drill.id, { ...v, max: x })} placeholder={drill.maxOnly ? "Up to" : "To"} />
      </div>
    );
  }

  const picked = drill ? ((draft[drill.id] as string[]) ?? []).length : 0;
  const sub = drill
    ? (drill.type === "multi" ? (picked ? `${picked} selected` : "Pick one or more") : drill.type === "single" ? "Pick one" : "Enter a range")
    : subtitle;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label={drill ? drill.label : "Filters"}>
      <div onClick={onClose} style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,0.4)" }} />
      <div className="relative w-full sm:rounded-[20px]" style={{ maxWidth: 480, maxHeight: "82%", minHeight: "46%", display: "flex", flexDirection: "column", background: "var(--paper)", borderRadius: "20px 20px 0 0", boxShadow: "var(--shadow-4)" }}>
        <div style={{ padding: "10px 18px 12px", borderBottom: "1px solid var(--border)" }}>
          <div style={{ width: 36, height: 4, borderRadius: 999, background: "var(--border-strong)", margin: "4px auto 12px" }} />
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            {drill && (
              <button type="button" onClick={back} aria-label="Back" style={{ width: 32, height: 32, marginLeft: -8, border: "none", background: "none", cursor: "pointer", color: "var(--ink)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                <ChevronLeft size={20} />
              </button>
            )}
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 17 }}>{drill ? drill.label : "Filters"}</div>
              {sub && <div style={{ fontSize: 12, color: "var(--ink-faint)", marginTop: 1 }}>{sub}</div>}
            </div>
            <button type="button" onClick={() => (drill ? set(drill.id, defaults[drill.id]) : setDraft(defaults))}
              style={{ border: "none", background: "none", cursor: "pointer", color: "var(--stamp-red-ink)", fontFamily: "var(--font-body)", fontWeight: 600, fontSize: 13 }}>
              {drill ? "Clear" : "Clear all"}
            </button>
          </div>
        </div>
        <div style={{ flex: 1, overflowY: "auto" }}>{body}</div>
        <div style={{ padding: "12px 18px calc(22px + env(safe-area-inset-bottom))", borderTop: "1px solid var(--border)" }}>
          {drill
            ? <Button variant="dark" size="block" onClick={back}>Done</Button>
            : <Button variant="dark" size="block" onClick={() => onApply(pruned)}>
                {!counting || n == null ? "Apply filters" : `Show ${n.toLocaleString("en-IN")} ${n === 1 ? noun[0] : noun[1]}`}
              </Button>}
        </div>
      </div>
    </div>
  );
}

/** Removable tags for applied filters — under the search bar; renders nothing until something is picked. */
export function AppliedFilterTags({
  fields, value, defaults, onChange, onOpen, style,
}: {
  fields: FsField[];
  value: FsValues;
  defaults: FsValues;
  onChange: (v: FsValues) => void;
  onOpen?: (fieldId: string) => void;
  style?: React.CSSProperties;
}) {
  const active = fields.filter((f) => !same(value[f.id], defaults[f.id]));
  if (!active.length) return null;
  const text = (f: FsField) => {
    const v = value[f.id];
    if (f.type === "toggle") return f.label;
    if (f.type === "multi") {
      const arr = (v as string[]) ?? [];
      const opts = optsOf(f, value);
      return arr.length === 1 ? (opts.find((o) => o.id === arr[0]) ?? { label: arr[0] }).label : `${f.label} · ${arr.length}`;
    }
    if (f.type === "single") return f.options?.find((o) => o.id === v)?.label ?? "";
    return `${f.label} · ${summary(f, v, value)}`;
  };
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 6, ...style }}>
      {active.map((f) => {
        const canOpen = !!onOpen && f.type !== "toggle";
        return (
          <span key={f.id} style={{ display: "inline-flex", alignItems: "center", gap: 2, height: 28, padding: "0 3px 0 11px", borderRadius: 9, whiteSpace: "nowrap", flexShrink: 0, fontFamily: "var(--font-body)", fontSize: 12.5, fontWeight: 600, border: "1px solid var(--stamp-red)", background: "var(--stamp-red-soft)", color: "var(--stamp-red-ink)" }}>
            {canOpen
              ? <button type="button" onClick={() => onOpen!(f.id)} style={{ border: "none", background: "none", padding: 0, font: "inherit", color: "inherit", cursor: "pointer", maxWidth: 170, overflow: "hidden", textOverflow: "ellipsis" }}>{text(f)}</button>
              : <span style={{ maxWidth: 170, overflow: "hidden", textOverflow: "ellipsis" }}>{text(f)}</span>}
            <button type="button" onClick={() => onChange(fsPrune(fields, { ...value, [f.id]: defaults[f.id] }))} aria-label={`Clear ${f.label}`}
              style={{ width: 22, height: 22, border: "none", background: "none", padding: 0, cursor: "pointer", color: "var(--stamp-red-ink)", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <X size={13} strokeWidth={2.4} />
            </button>
          </span>
        );
      })}
    </div>
  );
}

/** Sort as a compact inline dropdown on the results-count row ("Newest ▾"). */
export function SortDropdown({ value, options, onChange }: { value: string; options: FsOption[]; onChange: (v: string) => void }) {
  const cur = options.find((o) => o.id === value) ?? options[0];
  return (
    <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, fontWeight: 600, color: "var(--ink-mute)", position: "relative", cursor: "pointer", flexShrink: 0 }}>
      {cur.label}<ChevronDown size={12} />
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Sort" style={{ position: "absolute", inset: 0, opacity: 0, cursor: "pointer" }}>
        {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
    </label>
  );
}
