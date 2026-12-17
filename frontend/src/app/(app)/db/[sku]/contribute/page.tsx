"use client";

/**
 * v9 contribution form (design_v9 DbSchema.jsx DbContributeView) — /db/[sku]/contribute?kind=
 * fix | info | photos | duplicate | problem. Picking one of the category's Details fields
 * submits a `field` contribution (accepted → written onto the entry); title / description
 * changes go as fix / info notes. Your own pending entry saves directly (PATCH /mine).
 */

import { Suspense, useEffect, useMemo, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Check, Search } from "lucide-react";
import { api } from "@/lib/api";
import { useUser } from "@/lib/auth-context";
import { DetailHeader } from "@/components/DetailHeader";
import { Button, ProductPhoto, SectionLabel } from "@/components/ui";
import { ImageUploader } from "@/components/ImageUploader";
import { fireToast } from "@/components/gamification";
import { fieldDefs, fieldApplies } from "@/lib/catalogueFields";

interface Entry {
  sku: string; title: string; brand: string; category: string; description: string | null;
  fields?: Record<string, string>; reviewed?: boolean; submitted_by_handle: string | null;
}
interface Hit { sku: string; title: string; brand: string; thumbnail_url: string | null }

const META: Record<string, { title: string; cta: string }> = {
  fix: { title: "Fix details", cta: "Submit correction" },
  photos: { title: "Add photos", cta: "Submit photos" },
  info: { title: "Add missing info", cta: "Submit info" },
  duplicate: { title: "Report duplicate", cta: "Send report" },
  problem: { title: "Report a problem", cta: "Send report" },
};
const PROBLEMS = ["Bootleg / KO", "Wrong item in photos", "Not a real product", "Inappropriate content", "Other"];
const box: React.CSSProperties = { width: "100%", boxSizing: "border-box", height: 46, padding: "0 12px", borderRadius: 11, border: "1px solid var(--border-strong)", background: "var(--paper-soft)", fontFamily: "var(--font-body)", fontSize: 15, color: "var(--ink)", outline: "none" };
const chip = (on: boolean): React.CSSProperties => ({ padding: "7px 14px", borderRadius: 999, cursor: "pointer", border: `1px solid ${on ? "var(--ink)" : "var(--border)"}`, background: on ? "var(--ink)" : "var(--paper)", color: on ? "var(--paper)" : "var(--ink-mute)", fontFamily: "var(--font-body)", fontWeight: 600, fontSize: 12.5 });

export default function ContributePage() {
  return <Suspense fallback={null}><ContributeInner /></Suspense>;
}

function ContributeInner() {
  const { sku } = useParams<{ sku: string }>();
  const kind = useSearchParams().get("kind") ?? "fix";
  const router = useRouter();
  const { user } = useUser();
  const [entry, setEntry] = useState<Entry | null>(null);
  const [field, setField] = useState(kind === "info" ? "desc" : "title");
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  const [photos, setPhotos] = useState<string[]>([]);
  const [dupQ, setDupQ] = useState("");
  const [dupHits, setDupHits] = useState<Hit[]>([]);
  const [dupOf, setDupOf] = useState<Hit | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get<Entry>(`/catalogue/${encodeURIComponent(sku)}`).then(setEntry).catch(() => setEntry(null));
  }, [sku]);
  useEffect(() => {
    if (kind !== "duplicate" || dupQ.trim().length < 2) return;
    const t = setTimeout(() => {
      api.get<{ hits: Hit[] }>(`/catalogue/search?q=${encodeURIComponent(dupQ.trim())}&limit=8`)
        .then((d) => setDupHits((d?.hits ?? []).filter((h) => h.sku !== sku))).catch(() => {});
    }, 300);
    return () => clearTimeout(t);
  }, [dupQ, kind, sku]);

  const own = !!entry && !!user && entry.submitted_by_handle === user.handle && !entry.reviewed;
  const sel = useMemo(() => Object.fromEntries(Object.entries(entry?.fields ?? {}).map(([k, v]) => [k, [v]])), [entry]);
  const defs = entry ? fieldDefs(entry.category).filter((f) => f.id !== "set" && fieldApplies(f.id, sel)) : [];
  const fields = [{ id: "title", label: "Title", options: null as string[] | null }, ...defs.map((f) => ({ id: f.id, label: f.label, options: f.options })), { id: "desc", label: "Description", options: null }];
  const f = fields.find((x) => x.id === field);
  const current = !entry ? "" : field === "title" ? entry.title : field === "desc" ? entry.description ?? "" : field === "brand" ? (entry.fields?.brand === "Other" ? entry.brand : entry.fields?.brand ?? entry.brand) : entry.fields?.[field] ?? "";
  const xp = kind === "duplicate" || kind === "problem" ? 5 : entry?.reviewed ? 15 : 10;
  const ready = kind === "photos" ? photos.length > 0 : kind === "duplicate" ? !!dupOf : kind === "problem" ? !!reason : !!value.trim();
  const meta = META[kind] ?? META.fix;

  async function submit() {
    if (!entry || !ready || busy) return;
    setBusy(true);
    try {
      const isField = f?.options && field !== "title" && field !== "desc";
      if (own && (kind === "fix" || kind === "info")) {
        await api.patch(`/catalogue/${encodeURIComponent(sku)}/mine`,
          field === "title" ? { title: value } : field === "desc" ? { description: value } : { fields: { [field]: value } });
        fireToast("Your entry is updated · Still pending review");
      } else {
        const body =
          kind === "photos" ? { kind, photos, note } :
          kind === "duplicate" ? { kind, note: `Duplicate of ${dupOf!.sku} (${dupOf!.title})${note ? ` — ${note}` : ""}` } :
          kind === "problem" ? { kind, note: `${reason}${note ? ` — ${note}` : ""}` } :
          isField ? { kind: "field", field, value, note } :
          { kind: field === "desc" ? "info" : "fix", note: `${f?.label}: ${value}${note ? `\n${note}` : ""}` };
        await api.post(`/catalogue/${encodeURIComponent(sku)}/contributions`, body);
        fireToast(kind === "duplicate" || kind === "problem" ? `Report sent — thanks · +${xp} XP if it’s confirmed` : `Contribution sent for review · +${xp} XP and credit when it’s accepted`);
      }
      router.back();
    } catch (e) {
      fireToast(e instanceof Error ? e.message : "Couldn't send it");
    } finally {
      setBusy(false);
    }
  }

  if (!entry) return <div className="w-full max-w-[680px]" style={{ minHeight: "60vh" }} />;
  return (
    <div className="w-full max-w-[680px] flex flex-col" style={{ paddingBottom: 140 }}>
      <DetailHeader fallback={`/db/${encodeURIComponent(sku)}`} title={own ? "Edit your entry" : meta.title} subtitle={entry.title} />
      <div style={{ padding: 16 }}>
        {(kind === "fix" || kind === "info") && <>
          <SectionLabel>What needs changing?</SectionLabel>
          <select value={field} onChange={(e) => { setField(e.target.value); setValue(""); }} style={{ ...box, marginTop: 9 }} aria-label="Detail">
            {fields.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
          </select>
          <div style={{ marginTop: 16, fontSize: 12, color: "var(--ink-faint)" }}>Currently</div>
          <div style={{ marginTop: 4, fontSize: 14, color: current ? "var(--ink)" : "var(--ink-faint)", fontFamily: f?.options ? "var(--font-mono)" : "var(--font-body)" }}>{current || "Not set"}</div>
          <div style={{ marginTop: 16 }}><SectionLabel>Should be</SectionLabel></div>
          {f?.options ? (
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 9 }}>
              {f.options.map((o) => <button key={o} type="button" onClick={() => setValue(o)} style={chip(value === o)}>{o}</button>)}
            </div>
          ) : field === "desc" ? (
            <textarea value={value} onChange={(e) => setValue(e.target.value.slice(0, 500))} rows={5} placeholder="What’s in the box, accessories, release notes…" style={{ ...box, height: "auto", padding: "11px 13px", lineHeight: 1.55, resize: "none", marginTop: 9 }} />
          ) : (
            <input value={value} onChange={(e) => setValue(e.target.value)} placeholder={entry.title} style={{ ...box, marginTop: 9 }} />
          )}
          {f?.options && <div style={{ fontSize: 11.5, color: "var(--ink-faint)", marginTop: 8 }}>Not listed? Mention it in the note below.</div>}
        </>}

        {kind === "photos" && <>
          <SectionLabel>Photos</SectionLabel>
          <div style={{ fontSize: 12, color: "var(--ink-faint)", margin: "6px 0 9px" }}>Clear, well-lit photos of the item itself · up to 6</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {photos.map((u) => <div key={u} style={{ width: 64, height: 64, borderRadius: 11, overflow: "hidden" }}><ProductPhoto src={u} ratio="1/1" rounded={0} /></div>)}
            {photos.length < 6 && <div style={{ width: 64 }}><ImageUploader tile compact multiple maxFiles={6 - photos.length} label="Add" onUpload={(url) => setPhotos((p) => [...p, url].slice(0, 6))} /></div>}
          </div>
        </>}

        {kind === "duplicate" && <>
          <SectionLabel>Which entry is the original?</SectionLabel>
          <div style={{ display: "flex", alignItems: "center", gap: 8, height: 44, padding: "0 12px", marginTop: 9, borderRadius: 11, border: "1px solid var(--border-strong)", background: "var(--paper-soft)" }}>
            <Search size={16} style={{ color: "var(--ink-faint)" }} />
            <input value={dupQ} onChange={(e) => setDupQ(e.target.value)} placeholder="Search the database" style={{ flex: 1, minWidth: 0, border: "none", background: "transparent", outline: "none", fontFamily: "var(--font-body)", fontSize: 14.5 }} />
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 9 }}>
            {(dupQ.trim().length >= 2 ? dupHits : []).map((o) => (
              <button key={o.sku} type="button" onClick={() => setDupOf(o)} style={{ display: "flex", alignItems: "center", gap: 10, padding: 8, borderRadius: 12, cursor: "pointer", textAlign: "left",
                border: `1px solid ${dupOf?.sku === o.sku ? "var(--stamp-red)" : "var(--border)"}`, background: dupOf?.sku === o.sku ? "var(--stamp-red-soft)" : "var(--paper-soft)" }}>
                <div style={{ width: 44, height: 44, borderRadius: 8, overflow: "hidden", flexShrink: 0 }}><ProductPhoto src={o.thumbnail_url} ratio="1/1" rounded={0} tone="ink" /></div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: "var(--ink)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{o.title}</div>
                  <div style={{ fontSize: 11, color: "var(--ink-faint)", fontFamily: "var(--font-mono)" }}>{o.brand}</div>
                </div>
                {dupOf?.sku === o.sku && <Check size={16} style={{ color: "var(--stamp-red-ink)" }} />}
              </button>
            ))}
          </div>
        </>}

        {kind === "problem" && <>
          <SectionLabel>What’s wrong?</SectionLabel>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 9 }}>
            {PROBLEMS.map((o) => <button key={o} type="button" onClick={() => setReason(o)} style={chip(reason === o)}>{o}</button>)}
          </div>
        </>}

        {!own && <>
          <div style={{ marginTop: 20 }}><SectionLabel>Note (optional)</SectionLabel></div>
          <textarea value={note} onChange={(e) => setNote(e.target.value.slice(0, 280))} rows={3} placeholder="Source or anything that helps the review — e.g. a link to the brand’s page"
            style={{ ...box, height: "auto", padding: "11px 13px", lineHeight: 1.5, resize: "none", marginTop: 9, fontSize: 14 }} />
        </>}
      </div>

      <div className="ch-cta-bar">
        <Button variant="primary" size="block" disabled={!ready || busy} onClick={submit} style={ready ? undefined : { opacity: 0.5 }}>{own ? "Save changes" : meta.cta}</Button>
        {!own && <div style={{ fontSize: 11.5, color: "var(--ink-faint)", textAlign: "center", marginTop: 8 }}>
          {kind === "duplicate" || kind === "problem" ? `Reviewed by Scorred · +${xp} XP if confirmed` : `Reviewed by Scorred · +${xp} XP and credit when accepted`}
        </div>}
      </div>
    </div>
  );
}
