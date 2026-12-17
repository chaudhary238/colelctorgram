/**
 * v9 database fields (design_v9 DbSchema.jsx) — typed access to catalogue_fields.json,
 * the list shared with the backend (a backend test keeps both copies identical).
 * Founder 2026-12-17: these lists are canonical; TCG Set is the one data-driven field
 * (GET /catalogue/facets → sets per game, newest first).
 */
import spec from "./catalogue_fields.json";
import type { FsField, FsValues } from "@/components/FilterSheet";

export interface FieldDef { id: string; label: string; options: string[] }

const SCHEMA = spec.schema as Record<string, FieldDef[]>;

export function fieldDefs(category: string): FieldDef[] {
  return SCHEMA[category] ?? [];
}

const has = (d: FsValues, id: string, v: string) => ((d[id] as string[] | undefined) ?? []).includes(v);
const only = (d: FsValues, id: string, v: string) => {
  const a = (d[id] as string[] | undefined) ?? [];
  return a.length === 1 && a[0] === v;
};

/** Which fields apply given the other picks (v9 DbSchema showIf rules). */
export function fieldApplies(id: string, d: FsValues): boolean {
  switch (id) {
    case "grade": return has(d, "kitType", "Gunpla") || only(d, "brand", "Bandai");
    case "theme": return has(d, "brand", "LEGO") || has(d, "kitType", "Brick building set");
    case "set": return ((d.game as string[] | undefined) ?? []).length === 1;
    case "rarity": return has(d, "product", "Single card");
    default: return true;
  }
}

/** The category's fields as filter-sheet fields (all multi-select). */
export function dbFilterFields(category: string, tcgSets: Record<string, { id: string }[]>): FsField[] {
  return fieldDefs(category).map((f) => ({
    id: f.id,
    label: f.label,
    type: "multi" as const,
    ...(f.id === "set"
      ? { optionsFor: (d: FsValues) => (tcgSets[((d.game as string[]) ?? [])[0]] ?? []).map((s) => ({ id: s.id, label: s.id })) }
      : { options: f.options.map((o) => ({ id: o, label: o })) }),
    showIf: f.id === "grade" || f.id === "theme" || f.id === "set" || f.id === "rarity" ? (d: FsValues) => fieldApplies(f.id, d) : undefined,
  }));
}

/** Chip counts stay short at any size: 950 · 1.2k · 24k · 1.2M (v9 dbCompact). */
export function compactCount(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1e6) return (n < 10000 ? (Math.floor(n / 100) / 10).toFixed(1).replace(/\.0$/, "") : String(Math.floor(n / 1000))) + "k";
  return (Math.floor(n / 1e5) / 10).toFixed(1).replace(/\.0$/, "") + "M";
}
