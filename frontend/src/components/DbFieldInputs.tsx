"use client";

/**
 * v9 add-to-database fields (design_v9 DbSchema.jsx DbAttrFields / DbSearchPicker).
 * Every field of the category is mandatory. Short lists are a select with "Other — not
 * listed"; long lists (Brand, Line, Franchise…) open a searchable list — the first 8 show
 * as "Popular", typing filters all, and no match offers "Add 'x' as a new brand", which is
 * stored as Other (clean filters) with the typed text kept for the reviewer (`_new`).
 * Conditional fields (Grade for Gunpla, LEGO theme, Rarity for singles) appear when they apply.
 * TCG Set is free text — its list is data-driven (founder 2026-12-17).
 */

import { useState } from "react";
import { Check, Plus, Search, X } from "lucide-react";
import { SectionLabel } from "@/components/ui";
import { fieldApplies, fieldDefs } from "@/lib/catalogueFields";
import type { FsValues } from "@/components/FilterSheet";

export type DbAttrs = Record<string, string>; // field id → picked option; `${id}__new` → typed new value

const box = (bad: boolean, open = false): React.CSSProperties => ({
  width: "100%", boxSizing: "border-box", height: 46, padding: "0 12px", borderRadius: 11, marginTop: 9,
  border: `1px solid ${bad ? "var(--stamp-red)" : open ? "var(--ink)" : "var(--border-strong)"}`,
  background: "var(--paper-soft)", fontFamily: "var(--font-body)", fontSize: 15, color: "var(--ink)", outline: "none",
});

const sel = (a: DbAttrs): FsValues => Object.fromEntries(Object.entries(a).filter(([k, v]) => !k.endsWith("__new") && v).map(([k, v]) => [k, [v]]));

/** The fields shown for the current picks. */
export function dbFormFields(category: string, attrs: DbAttrs) {
  const s = sel(attrs);
  return fieldDefs(category).filter((f) => fieldApplies(f.id, s));
}

/** Field ids still missing a value. */
export function dbMissing(category: string, attrs: DbAttrs): string[] {
  return dbFormFields(category, attrs).filter((f) => !(attrs[f.id] ?? "").trim()).map((f) => f.id);
}

/** → the `fields` payload for POST /items ({…, _new: {…}}). */
export function dbFieldsPayload(category: string, attrs: DbAttrs): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const fresh: Record<string, string> = {};
  for (const f of dbFormFields(category, attrs)) {
    const v = attrs[f.id];
    if (!v) continue;
    out[f.id] = v;
    const typed = (attrs[`${f.id}__new`] ?? "").trim();
    if (v === "Other" && typed) fresh[f.id] = typed;
  }
  if (Object.keys(fresh).length) out._new = fresh;
  return out;
}

function SearchPicker({ label, opts, value, typed, bad, onPick, onAdd }: {
  label: string; opts: string[]; value: string; typed: string; bad: boolean;
  onPick: (o: string) => void; onAdd: (t: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const qq = q.trim().toLowerCase();
  const list = qq ? opts.filter((o) => o.toLowerCase().includes(qq)) : opts.slice(0, 8);
  const exact = !!qq && opts.some((o) => o.toLowerCase() === qq);
  const shown = value === "Other" ? typed : value;
  const noun = label.toLowerCase();
  const row: React.CSSProperties = { display: "flex", alignItems: "center", gap: 10, width: "100%", minHeight: 44, padding: "0 13px", border: "none", borderTop: "1px solid var(--border)", background: "none", cursor: "pointer", fontFamily: "var(--font-body)", fontSize: 14, textAlign: "left", color: "var(--ink)" };
  return (
    <div>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
        style={{ ...box(bad, open), display: "flex", alignItems: "center", gap: 8, cursor: "pointer", textAlign: "left", color: shown ? "var(--ink)" : "var(--ink-faint)" }}>
        <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {shown || `Select ${noun}`}
          {shown && value === "Other" ? <span style={{ fontSize: 11.5, color: "var(--ink-faint)", marginLeft: 6 }}>new · goes to review</span> : null}
        </span>
        <Search size={16} style={{ color: "var(--ink-faint)", flexShrink: 0 }} />
      </button>
      {open && (
        <div style={{ marginTop: 6, borderRadius: 12, border: "1px solid var(--border-strong)", background: "var(--paper)", overflow: "hidden", boxShadow: "0 8px 22px rgba(0,0,0,.08)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, height: 44, padding: "0 12px", background: "var(--paper-soft)" }}>
            <Search size={16} style={{ color: "var(--ink-faint)" }} />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${opts.length} ${noun}s`} aria-label={`Search ${noun}`}
              style={{ flex: 1, minWidth: 0, border: "none", background: "transparent", outline: "none", fontFamily: "var(--font-body)", fontSize: 14.5, color: "var(--ink)" }} />
            {q && <button type="button" onClick={() => setQ("")} aria-label="Clear" style={{ border: "none", background: "none", padding: 0, cursor: "pointer", color: "var(--ink-faint)", display: "flex" }}><X size={15} /></button>}
          </div>
          {!qq && <div style={{ padding: "8px 13px 4px", fontFamily: "var(--font-mono)", fontSize: 10, fontWeight: 700, letterSpacing: "0.1em", color: "var(--ink-faint)", textTransform: "uppercase", borderTop: "1px solid var(--border)" }}>Popular</div>}
          <div style={{ maxHeight: 264, overflowY: "auto" }}>
            {list.map((o) => (
              <button key={o} type="button" onClick={() => { onPick(o); setOpen(false); setQ(""); }}
                style={{ ...row, fontWeight: o === value ? 700 : 400, color: o === value ? "var(--stamp-red-ink)" : "var(--ink)", background: o === value ? "var(--stamp-red-soft)" : "none" }}>
                <span style={{ flex: 1 }}>{o}</span>{o === value && <Check size={15} />}
              </button>
            ))}
            {!qq && opts.length > 8 && <div style={{ ...row, cursor: "default", fontSize: 12, color: "var(--ink-faint)" }}>Type to search all {opts.length}</div>}
            {qq && !exact && (
              <button type="button" onClick={() => { onAdd(q.trim()); setOpen(false); setQ(""); }} style={{ ...row, color: "var(--stamp-red-ink)", fontWeight: 700 }}>
                <Plus size={16} /><span style={{ flex: 1 }}>Add &ldquo;{q.trim()}&rdquo; as a new {noun}</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function DbFieldInputs({ category, attrs, setAttrs, tried }: {
  category: string; attrs: DbAttrs; setAttrs: React.Dispatch<React.SetStateAction<DbAttrs>>; tried: boolean;
}) {
  const miss = dbMissing(category, attrs);
  const set = (id: string, v: string) => setAttrs((a) => {
    const next: DbAttrs = { ...a, [id]: v };
    if (v !== "Other") delete next[`${id}__new`];
    // Drop picks on fields that just stopped applying (e.g. Grade once Gunpla is unpicked).
    const s = sel(next);
    for (const f of fieldDefs(category)) if (!fieldApplies(f.id, s)) { delete next[f.id]; delete next[`${f.id}__new`]; }
    if (id === "game") delete next.set;
    return next;
  });
  return <>
    {dbFormFields(category, attrs).map((f) => {
      const bad = tried && miss.includes(f.id);
      const opts = f.options.filter((o) => o !== "Other" && !o.startsWith("Original / Other"));
      const otherVal = f.options.find((o) => o === "Other" || o.startsWith("Original / Other")) ?? "Other";
      return (
        <div key={f.id} style={{ marginTop: 18 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <SectionLabel>{f.label}</SectionLabel>
            <span style={{ color: bad ? "var(--stamp-red-ink)" : "var(--ink-ghost)", fontSize: 13, fontWeight: 700 }}>*</span>
            {bad && <span style={{ fontSize: 11, color: "var(--stamp-red-ink)", marginLeft: "auto" }}>Required</span>}
          </div>
          {f.id === "set" && category === "tcg" ? (
            <input value={attrs.set ?? ""} onChange={(e) => setAttrs((a) => ({ ...a, set: e.target.value }))} placeholder="e.g. SV: Prismatic Evolutions" style={box(bad)} />
          ) : opts.length > 10 ? (
            <SearchPicker label={f.label} opts={opts} value={attrs[f.id] ?? ""} typed={attrs[`${f.id}__new`] ?? ""} bad={bad}
              onPick={(o) => set(f.id, o)}
              onAdd={(t) => setAttrs((a) => ({ ...a, [f.id]: otherVal, [`${f.id}__new`]: t }))} />
          ) : (
            <select value={attrs[f.id] ?? ""} onChange={(e) => set(f.id, e.target.value)} aria-label={f.label}
              style={{ ...box(bad), color: attrs[f.id] ? "var(--ink)" : "var(--ink-faint)" }}>
              <option value="">Select {f.label.toLowerCase()}</option>
              {opts.map((o) => <option key={o} value={o}>{o}</option>)}
              <option value={otherVal}>Other — not listed</option>
            </select>
          )}
        </div>
      );
    })}
  </>;
}
