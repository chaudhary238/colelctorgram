"use client";

/**
 * v9 add-to-database fields (design_v9 DbSchema.jsx DbAttrFields / DbSearchPicker).
 * Every field of the category is mandatory. Short lists are a select; long lists (Brand,
 * Franchise…) open a searchable list — the first 8 show as "Popular", typing filters all.
 * Every list ends with "Other (not listed)", the ONLY way to add a new value (19 Dec): it
 * opens a required name box. Stored as Other (clean filters) with the typed text kept for
 * the reviewer (`_new`).
 * Conditional fields (Grade for Gunpla, LEGO theme, Rarity for singles) appear when they apply.
 * TCG Set is free text — its list is data-driven (founder 2026-12-17).
 */

import { useState } from "react";
import { Check, Search, Sparkle, X } from "lucide-react";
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
  return dbFormFields(category, attrs)
    .filter((f) => !dbValue(attrs, f.id) || (needsName(category, f.id, attrs) && !(attrs[`${f.id}__new`] ?? "").trim()))
    .map((f) => f.id);
}

/** "Other" picked from a list, so its name must be typed (TCG Set is free text already). */
const needsName = (category: string, id: string, attrs: DbAttrs) =>
  attrs[id] === "Other" && !(category === "tcg" && id === "set");

/** What the field says: the typed name when "Other" is picked, else the picked option. */
export function dbValue(attrs: DbAttrs, id: string): string {
  return (attrs[id] === "Other" ? (attrs[`${id}__new`] ?? "").trim() || "Other" : attrs[id] ?? "").trim();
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

function SearchPicker({ label, opts, value, typed, bad, onPick, onOther }: {
  label: string; opts: string[]; value: string; typed: string; bad: boolean;
  onPick: (o: string) => void; onOther: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const qq = q.trim().toLowerCase();
  const list = qq ? opts.filter((o) => o.toLowerCase().includes(qq)) : opts.slice(0, 8);
  const isOther = value === "Other";
  const shown = isOther ? typed || "Other" : value;
  const noun = label.toLowerCase();
  const row: React.CSSProperties = { display: "flex", alignItems: "center", gap: 10, width: "100%", minHeight: 44, padding: "0 13px", border: "none", borderTop: "1px solid var(--border)", background: "none", cursor: "pointer", fontFamily: "var(--font-body)", fontSize: 14, textAlign: "left", color: "var(--ink)" };
  return (
    <div>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
        style={{ ...box(bad, open), display: "flex", alignItems: "center", gap: 8, cursor: "pointer", textAlign: "left", color: shown ? "var(--ink)" : "var(--ink-faint)" }}>
        <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {shown || `Select ${noun}`}
          {isOther && typed ? <span style={{ fontSize: 11.5, color: "var(--ink-faint)", marginLeft: 6 }}>new · goes to review</span> : null}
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
            {qq && !list.length && <div style={{ ...row, cursor: "default", fontSize: 12.5, color: "var(--ink-faint)" }}>No {noun} matches &ldquo;{q.trim()}&rdquo;. Pick Other below and type it.</div>}
            <button type="button" onClick={() => { onOther(); setOpen(false); setQ(""); }}
              style={{ ...row, fontWeight: isOther ? 700 : 400, color: isOther ? "var(--stamp-red-ink)" : "var(--ink)" }}>
              <span style={{ flex: 1 }}>Other (not listed)</span>{isOther && <Check size={15} />}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** After a scan: teal "Filled by AI" while the value is untouched, amber while still empty. */
export function AiMark({ state }: { state: "ai" | "missing" | "own" | null }) {
  if (!state) return null;
  const ai = state === "ai";
  return (
    <span style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12, fontWeight: 600, color: ai ? "var(--verified-teal)" : "color-mix(in srgb, var(--grail-gold-deep) 55%, var(--ink))" }}>
      {ai && <Sparkle size={12} />}{ai ? "Filled by AI" : state === "missing" ? "Not found in photo" : "Add this yourself"}
    </span>
  );
}

export function DbFieldInputs({ category, attrs, setAttrs, tried, scanned }: {
  /** What the scan filled in; undefined on the manual form. */
  scanned?: DbAttrs;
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
      const opts = f.options.filter((o) => o !== "Other");
      return (
        <div key={f.id} style={{ marginTop: 18 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <SectionLabel>{f.label}</SectionLabel>
            <span style={{ color: bad ? "var(--stamp-red-ink)" : "var(--ink-ghost)", fontSize: 13, fontWeight: 700 }}>*</span>
            {bad ? <span style={{ fontSize: 11, color: "var(--stamp-red-ink)", marginLeft: "auto" }}>Required</span>
              : scanned && <AiMark state={!attrs[f.id] ? "missing" : dbValue(attrs, f.id) === dbValue(scanned, f.id) ? "ai" : null} />}
          </div>
          {f.id === "set" && category === "tcg" ? (
            <input value={attrs.set ?? ""} onChange={(e) => setAttrs((a) => ({ ...a, set: e.target.value }))} placeholder="e.g. SV: Prismatic Evolutions" style={box(bad)} />
          ) : opts.length > 10 ? (
            <SearchPicker label={f.label} opts={opts} value={attrs[f.id] ?? ""} typed={attrs[`${f.id}__new`] ?? ""} bad={bad}
              onPick={(o) => set(f.id, o)}
              onOther={() => set(f.id, "Other")} />
          ) : (
            <select value={attrs[f.id] ?? ""} onChange={(e) => set(f.id, e.target.value)} aria-label={f.label}
              style={{ ...box(bad), color: attrs[f.id] ? "var(--ink)" : "var(--ink-faint)" }}>
              <option value="">Select {f.label.toLowerCase()}</option>
              {opts.map((o) => <option key={o} value={o}>{o}</option>)}
              <option value="Other">Other (not listed)</option>
            </select>
          )}
          {needsName(category, f.id, attrs) && (
            <input value={attrs[`${f.id}__new`] ?? ""} onChange={(e) => { const t = e.target.value; setAttrs((a) => ({ ...a, [`${f.id}__new`]: t })); }}
              maxLength={120} placeholder={`Enter ${f.label.toLowerCase()}`} aria-label={`Other ${f.label.toLowerCase()}`} style={{ ...box(bad), marginTop: 8 }} />
          )}
        </div>
      );
    })}
  </>;
}
