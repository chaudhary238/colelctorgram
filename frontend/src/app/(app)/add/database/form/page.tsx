"use client";

/**
 * Add to database — contribute a NEW entry to the shared Scorred catalogue.
 *
 * design_v9 ContributeItemForm (founder 2026-12-17): Title · Category · the category's
 * fields (all mandatory, v9 closed lists — DbFieldInputs) · Estimated price* · Description*
 * · Photos*. Brand/scale/year inputs are gone (Brand is a field; Year was dropped in v9).
 * The +50 XP is paid once Scorred REVIEWS the entry, so the success screen is "Under review".
 *
 * Scan design 2026-12-24: this is the last step of /add/database. `?scan=<id>` prefills it from
 * an AI scan (each field says who filled it); `&new=1` = the user said the match isn't theirs.
 * Close matches show under Title; submit lands on the entry's own page, which carries the
 * "Under review" card (the old success screen is gone).
 *
 * (Earlier history below.)
 *
 * A faithful port of design_v7's `ContributeItemForm` (app/ExploreView.jsx). Founder,
 * 2026-08-05: "design_v7 is simpler". It is — six fields and nothing else:
 *
 *     Title* · Category · Brand* · Scale + Year · Estimated value · Photos*
 *
 * This used to be `mode=intel` inside `/add/catalogue`, a form shared with the In-hand
 * and Pre-order flows. Sharing it meant a contributor also met Description, the TCG
 * spec block (language / product type / graded / grader / grade), scale CHIPS with an
 * "Other" escape hatch, and per-photo public/private toggles — none of which exist in
 * v7, and none of which describe a catalogue record. Those fields still belong to
 * adding YOUR copy of something, so they stay on `/add/catalogue`; they just don't
 * belong here. Splitting the two also simplifies that file rather than adding another
 * `isIntel &&` branch to it.
 *
 * Losing the rich form is SAFE because de-duplication is enforced SERVER-side:
 * `services/catalogue.resolve_or_create` fuzzy-matches the title and auto-links to an
 * existing SKU above its HIGH threshold, so a plain text input cannot mint a duplicate
 * (DV6-12). The brand input keeps a `<datalist>` for the same reason — one field, as in
 * v7, but suggesting the canonical spelling so the catalogue doesn't collect
 * "Hot Toys" / "hot toys" / "HotToys".
 */

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Info, X } from "lucide-react";
import { api } from "@/lib/api";
import { track } from "@/lib/analytics";
import { DetailHeader } from "@/components/DetailHeader";
import { ProductPhoto, SectionLabel } from "@/components/ui";
import { ImageUploader } from "@/components/ImageUploader";
import { DupeCheck } from "@/components/DupeCheck";
import { tokenCount, type ScanResult } from "@/lib/tokens";
import { AiMark, DbFieldInputs, dbFormFields, dbFieldsPayload, dbMissing, dbValue, type DbAttrs } from "@/components/DbFieldInputs";
import { fireToast } from "@/components/gamification";
import { ADD_CATEGORIES } from "@/lib/catalog";

const DB_NEW_XP = 50;      // EARN_RULES.db_new — keep in step with the backend
const PHOTO_MAX = 6;       // v7/v8: "At least 1 required · up to 6"
const DESC_MAX = 500;      // v8 ContributeItemForm — counter goes red past DESC_MAX - 60

const field = (bad: boolean): React.CSSProperties => ({
  width: "100%", boxSizing: "border-box", height: 46, padding: "0 13px", borderRadius: 11,
  border: `1px solid ${bad ? "var(--stamp-red)" : "var(--border-strong)"}`,
  background: "var(--paper-soft)", fontFamily: "var(--font-body)", fontSize: 15,
  color: "var(--ink)", outline: "none",
});

// Same pill styling as the category chips above — QA #14 scale chips reuse it.

/** Section label with the required asterisk + inline "Required" once submit was tried. */
function Req({ children, missing, tried, mark = null }: { children: React.ReactNode; missing: boolean; tried: boolean; mark?: React.ComponentProps<typeof AiMark>["state"] }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 9 }}>
      <SectionLabel>{children}</SectionLabel>
      <span style={{ color: missing && tried ? "var(--stamp-red-ink)" : "var(--ink-ghost)", fontSize: 13, fontWeight: 700 }}>*</span>
      {missing && tried ? <span style={{ fontSize: 11, color: "var(--stamp-red-ink)", marginLeft: "auto" }}>Required</span> : <AiMark state={mark} />}
    </div>
  );
}

interface Draft { title: string; cat: string; attrs: DbAttrs; est: string; desc: string; photos: string[] }
const DRAFT_KEY = "ch_add_db_draft"; // kept only while the user looks at a possible duplicate

function takeDraft(id: string): Draft | null {
  try {
    const d = JSON.parse(sessionStorage.getItem(DRAFT_KEY) ?? "null");
    return d?.id === id ? d.draft : null;
  } catch { return null; }
}

function EntryForm({ scan, confirmedNew }: { scan: ScanResult | null; confirmedNew: boolean }) {
  const router = useRouter();
  const ai = scan?.result ?? null;
  const draftId = scan?.id ?? "manual";
  const [start] = useState<Draft>(() => takeDraft(draftId) ?? {
    title: ai?.title ?? "", cat: ai?.category ?? "figures", attrs: ai?.attrs ?? {}, est: "", desc: ai?.description ?? "", photos: scan ? [scan.photo_url] : [],
  });

  const [title, setTitle] = useState(start.title);
  const [cat, setCat] = useState(start.cat);
  const [attrs, setAttrs] = useState<DbAttrs>(start.attrs);
  const [est, setEst] = useState(start.est);
  const [desc, setDesc] = useState(start.desc);
  const [photos, setPhotos] = useState<string[]>(start.photos);
  // The title the user said is none of the matches; a different title asks again.
  const [notThese, setNotThese] = useState<string | null>(confirmedNew ? start.title.trim() : null);
  const isNew = notThese !== null && notThese === title.trim();

  useEffect(() => { try { sessionStorage.removeItem(DRAFT_KEY); } catch { /* private mode */ } }, []);
  function openMatch(sku: string) {
    const draft: Draft = { title, cat, attrs, est, desc, photos };
    try { sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ id: draftId, draft })); } catch { /* private mode */ }
    router.push(`/db/${encodeURIComponent(sku)}`);
  }

  // "We filled in 5 of 8 details": title, category, the category's fields, price, description.
  const aiFields = ai ? dbFormFields(ai.category, ai.attrs) : [];
  const aiFilled = ai ? 2 + (ai.description ? 1 : 0) + aiFields.filter((f) => ai.attrs[f.id]).length : 0;

  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const missTitle = !title.trim();
  const missFields = dbMissing(cat, attrs).length > 0;
  const missEst = !(Number(est) > 0);
  const missDesc = !desc.trim();
  const aiDesc = !!ai?.description && desc === ai.description; // still the AI's own words
  const missPhoto = photos.length < 1;
  const invalid = missTitle || missFields || missEst || missDesc || missPhoto;

  async function submit() {
    // DV8 — invalid submit toasts, per v8 (ExploreView.jsx:402).
    if (invalid) { setTried(true); fireToast("Fill the required fields marked *"); return; }
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const item = await api.post<{ id: string; sku?: string | null; db_new_xp?: number; catalogue_matched?: boolean }>("/items", {
        custom_title: title.trim(),
        // Brand column: the listed brand, the typed new one, or (TCG) the game.
        brand: dbValue(attrs, cat === "tcg" ? "game" : "brand"),
        category: cat,
        // Legacy scale column only for a real ratio (the field itself is in `fields`).
        scale: /^1\/\d+$/.test(dbValue(attrs, "scale")) ? dbValue(attrs, "scale") : null,
        description: desc.trim(),
        fields: dbFieldsPayload(cat, attrs),
        // Seeds catalogue.est_retail_price on a NEW entry (public fact, not a purchase price).
        value: est ? Number(est) * 100 : 0,
        value_currency: "INR",
        // A new catalogue entry REQUIRES a public reference image (DV6-13); the server
        // 400s a coverless create, which is why Photos is a required field here.
        cover_url: photos[0],
        status: "intel",
        confirmed_new: isNew,
        scan_id: ai ? scan?.id : null,
      });
      track("item_added", { method: scan ? "database_scan" : "database_entry", status: "intel" });
      for (const url of photos) {
        await api.post(`/items/${item.id}/photos?url=${encodeURIComponent(url)}&is_public=true`);
      }
      fireToast(item.catalogue_matched ? "Already in the database, so we opened that entry" : `Added to the database · +${DB_NEW_XP} XP once it’s reviewed`);
      router.replace(item.sku ? `/db/${encodeURIComponent(item.sku)}` : `/item/${item.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not add this item");
      setSaving(false);
    }
  }

  // ── Form ────────────────────────────────────────────────────────────────────
  return (
    <div className="w-full max-w-[680px] flex flex-col">
      <DetailHeader fallback="/add/database" title="Add to database" subtitle="Shared catalogue entry" />

      <div style={{ padding: 20 }}>
        {scan && ai && (
          <div style={{ display: "flex", gap: 12, padding: 14, marginBottom: 20, borderRadius: 14, background: "var(--verified-teal-soft)" }}>
            <span style={{ width: 56, flexShrink: 0 }}><ProductPhoto tone="ink" src={scan.photo_url} ratio="1/1" rounded={11} /></span>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 14.5, fontWeight: 700 }}>We filled in {aiFilled} of {aiFields.length + 4} details</div>
              <div style={{ fontSize: 13, color: "var(--ink-soft)", marginTop: 2, lineHeight: 1.45 }}>{ai.searched ? "Some details were looked up online, so check they match your item. " : ""}Please check every field before you submit.</div>
              <div style={{ fontSize: 12.5, fontWeight: 700, color: "var(--forest)", marginTop: 4 }}>1 token used · {tokenCount(scan)} left</div>
            </div>
          </div>
        )}
        <Req missing={missTitle} tried={tried} mark={ai && title.trim() === ai.title ? "ai" : null}>Title</Req>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Hot Toys MMS601 · Iron Man Mark 85" style={field(missTitle && tried)} />
        {!isNew && <DupeCheck title={title} onOpen={openMatch} onNone={() => setNotThese(title.trim())} />}

        <div style={{ marginTop: 18, display: "flex", alignItems: "center" }}><SectionLabel>Category</SectionLabel><AiMark state={ai && cat === ai.category ? "ai" : null} /></div>
        <div style={{ display: "flex", gap: 7, flexWrap: "wrap", marginTop: 9 }}>
          {ADD_CATEGORIES.map((c) => {
            const on = cat === c.id;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => { setCat(c.id); setAttrs({}); }}
                style={{
                  padding: "8px 13px", borderRadius: 999, cursor: "pointer",
                  border: `1px solid ${on ? "var(--ink)" : "var(--border-strong)"}`,
                  background: on ? "var(--ink)" : "var(--paper-soft)",
                  color: on ? "var(--paper)" : "var(--ink)",
                  fontFamily: "var(--font-body)", fontWeight: on ? 600 : 500, fontSize: 13, lineHeight: 1,
                }}
              >
                {c.label}
              </button>
            );
          })}
        </div>

        {/* v9: the category's fields, every one mandatory (closed lists; Other for unlisted). */}
        <DbFieldInputs category={cat} attrs={attrs} setAttrs={setAttrs} tried={tried} scanned={ai && cat === ai.category ? ai.attrs : undefined} />

        <div style={{ marginTop: 18 }}><Req missing={missEst} tried={tried} mark={ai && missEst ? "own" : null}>Estimated price (INR)</Req></div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, height: 46, padding: "0 13px", borderRadius: 11, border: `1px solid ${missEst && tried ? "var(--stamp-red)" : "var(--border-strong)"}`, background: "var(--paper-soft)" }}>
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 17, color: "var(--ink-faint)" }}>₹</span>
          <input value={est} onChange={(e) => setEst(e.target.value.replace(/[^0-9]/g, ""))} inputMode="numeric" placeholder="0" aria-label="Estimated price"
            style={{ flex: 1, minWidth: 0, border: "none", background: "transparent", outline: "none", fontFamily: "var(--font-mono)", fontWeight: 600, fontSize: 16, color: "var(--ink)" }} />
        </div>

        <div style={{ fontSize: 11.5, color: "var(--ink-faint)", margin: "7px 2px 0", lineHeight: 1.45 }}>Shown until the first owner adds what they paid. After that, owners&rsquo; prices take over.</div>

        {/* DV8 — description with a live counter (red inside the last 60 chars), helper line
            and worked example placeholder (v8 ExploreView.jsx:490-497). */}
        <div style={{ marginTop: 18, display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
          <SectionLabel>Description</SectionLabel>
          <span style={{ color: missDesc && tried ? "var(--stamp-red-ink)" : "var(--ink-ghost)", fontSize: 13, fontWeight: 700 }}>*</span>
          <AiMark state={aiDesc ? "ai" : ai && missDesc && !tried ? "own" : null} />
          <span style={{ marginLeft: aiDesc || (ai && missDesc && !tried) ? 8 : "auto", fontFamily: "var(--font-mono)", fontSize: 11, color: desc.length > DESC_MAX - 60 ? "var(--stamp-red-ink)" : "var(--ink-ghost)" }}>{desc.length}/{DESC_MAX}</span>
        </div>
        <div style={{ fontSize: 12, color: "var(--ink-faint)", marginBottom: 9, lineHeight: 1.45 }}>
          What&rsquo;s in the box, articulation, accessories, release notes — anything a collector should know.
        </div>
        <textarea
          value={desc}
          onChange={(e) => setDesc(e.target.value.slice(0, DESC_MAX))}
          rows={5}
          placeholder="e.g. 1/6 scale die-cast figure with LED light-up arc reactor, 2 interchangeable head sculpts, 10 swappable hands, magnetic display base. Released as part of the Endgame line."
          style={{ width: "100%", boxSizing: "border-box", padding: "11px 13px", borderRadius: 11, border: `1px solid ${missDesc && tried ? "var(--stamp-red)" : "var(--border-strong)"}`, background: "var(--paper-soft)", fontFamily: "var(--font-body)", fontSize: 14.5, lineHeight: 1.55, color: "var(--ink)", outline: "none", resize: "none" }}
        />

        <div style={{ marginTop: 18 }}><Req missing={missPhoto} tried={tried}>Photos</Req></div>
        <div style={{ fontSize: 12, color: "var(--ink-faint)", marginBottom: 9 }}>
          {scan
            ? <>Your scan photo is added. You can add {PHOTO_MAX - 1} more for free. Everyone sees these on the item&rsquo;s page.</>
            : <>At least 1 required · up to {PHOTO_MAX}. These are the catalogue&rsquo;s shared reference images.</>}
        </div>
        {photos.length > 0 && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 11 }}>
            {photos.map((url, i) => (
              <div key={url} style={{ position: "relative", width: 72, height: 72, flexShrink: 0 }}>
                <ProductPhoto tone="ink" src={url} ratio="1/1" rounded={11} />
                {i === 0 && (
                  <span style={{ position: "absolute", bottom: 4, left: 4, background: "var(--verified-teal)", color: "var(--paper)", fontWeight: 700, fontSize: 8.5, letterSpacing: "0.06em", textTransform: "uppercase", padding: "2px 5px", borderRadius: 4 }}>
                    Cover
                  </span>
                )}
                <button type="button" onClick={() => setPhotos((p) => p.filter((_, j) => j !== i))} aria-label="Remove photo"
                  style={{ position: "absolute", top: -6, right: -6, width: 22, height: 22, borderRadius: "50%", cursor: "pointer", background: "var(--ink)", color: "var(--paper)", border: "2px solid var(--paper)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <X size={11} strokeWidth={3} />
                </button>
              </div>
            ))}
          </div>
        )}
        {photos.length < PHOTO_MAX && (
          <ImageUploader
            multiple
            maxFiles={PHOTO_MAX - photos.length}
            onUpload={(url) => setPhotos((p) => (p.length < PHOTO_MAX ? [...p, url] : p))}
            label={photos.length ? `Add more (up to ${PHOTO_MAX - photos.length})` : "Add photos"}
          />
        )}

        {error && <div style={{ marginTop: 14, fontSize: 13, color: "var(--stamp-red-ink)" }}>{error}</div>}

        {/* DV8 — Info glyph, not Camera (the note is about review, not photos). */}
        <div style={{ display: "flex", alignItems: "center", gap: 7, marginTop: 16, fontSize: 11.5, color: "var(--ink-faint)", lineHeight: 1.45 }}>
          <Info size={14} style={{ flexShrink: 0 }} />
          <span>Entries are reviewed by the Scorred team. Duplicates are merged into the existing entry.</span>
        </div>
      </div>

      {/* DV8 — sticky footer CTA (no Check icon) + v8's own-a-copy note (ExploreView.jsx:452-458). */}
      <div
        className="sticky z-10 bg-[var(--paper)] border-t border-[var(--border)] bottom-0"
        style={{ padding: "12px 20px calc(12px + env(safe-area-inset-bottom))", marginTop: 6 }}
      >
        <button
          onClick={submit}
          disabled={saving}
          type="button"
          style={{
            display: "flex", alignItems: "center", justifyContent: "center", gap: 8, width: "100%",
            height: 48, borderRadius: 13, border: "none", cursor: saving ? "wait" : "pointer",
            background: "var(--stamp-red)", color: "var(--paper)",
            fontFamily: "var(--font-body)", fontWeight: 700, fontSize: 15,
            opacity: invalid ? 0.55 : 1,
          }}
        >
          {saving ? "Adding…" : "Add to Database"}
        </button>
        <div style={{ fontSize: 11.5, color: "var(--ink-faint)", textAlign: "center", marginTop: 8, lineHeight: 1.4 }}>
          +{DB_NEW_XP} XP once it&rsquo;s reviewed · You can add it to your collection right after.
        </div>
      </div>
    </div>
  );
}

/** Loads the scan (it survives a reload) before the form's first values are set. */
function FormFromUrl() {
  const params = useSearchParams();
  const router = useRouter();
  const id = params.get("scan");
  const [scan, setScan] = useState<ScanResult | null>(null);
  useEffect(() => {
    if (!id) return;
    let alive = true;
    api.get<ScanResult>(`/scans/${encodeURIComponent(id)}`)
      .then((r) => { if (!alive) return; if (r.result) setScan(r); else router.replace("/add/database"); })
      .catch(() => { if (alive) { fireToast("Couldn't load that scan"); router.replace("/add/database"); } });
    return () => { alive = false; };
  }, [id, router]);
  if (id && scan?.id !== id) {
    return <div className="w-full max-w-[680px]"><DetailHeader fallback="/add/database" title="Add to database" /><div style={{ padding: 20, fontSize: 13.5, color: "var(--ink-mute)" }}>Loading your scan…</div></div>;
  }
  return <EntryForm key={id ?? "manual"} scan={id ? scan : null} confirmedNew={params.get("new") === "1"} />;
}

export default function AddToDatabaseFormPage() {
  return <Suspense fallback={null}><FormFromUrl /></Suspense>;
}
