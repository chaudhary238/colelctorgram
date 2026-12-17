"use client";

/**
 * v9 database contributions (design_v9 DbSchema.jsx DbImproveSheet / DbDetails card).
 * "Contribute to this" lists Fix details · Add photos · Add missing info · Report duplicate ·
 * Report a problem; each opens /db/[sku]/contribute?kind=…. Every contribution is reviewed
 * by Scorred; accepted ones earn +10 XP (+15 on a reviewed entry, +5 a confirmed report)
 * and credit on the entry. Your own PENDING entry instead offers Edit details and
 * Delete entry — or Request removal once other collectors use it.
 */

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight, Pencil, Camera, FileText, Layers, Flag, Trash2, Users } from "lucide-react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui";
import { fireToast } from "@/components/gamification";

export function ContributeCard({ ownPending, onOpen }: { ownPending: boolean; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} style={{
      display: "flex", alignItems: "center", gap: 10, width: "100%", marginTop: 14, padding: "11px 13px", borderRadius: 12,
      border: "1px dashed var(--border-strong)", background: "var(--paper-soft)", cursor: "pointer", textAlign: "left", fontFamily: "var(--font-body)" }}>
      <Pencil size={16} style={{ color: "var(--verified-teal)", flexShrink: 0 }} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13.5, fontWeight: 700, color: "var(--ink)" }}>{ownPending ? "Edit or delete your entry" : "Contribute to this"}</div>
        <div style={{ fontSize: 11.5, color: "var(--ink-faint)", marginTop: 1 }}>
          {ownPending ? "You can still change or remove it while it’s pending review" : "Spot a mistake or missing detail? Contributions are credited to your profile."}
        </div>
      </div>
      <ChevronRight size={14} style={{ color: "var(--ink-faint)", flexShrink: 0 }} />
    </button>
  );
}

/** "Added by @x · N contributors ›" → the Contributors screen. */
export function CreditsLine({ sku, addedBy, count }: { sku: string; addedBy: string | null; count: number }) {
  return (
    <Link href={`/db/${encodeURIComponent(sku)}/contributors`} style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11.5, color: "var(--verified-teal)", textDecoration: "none" }}>
      <Users size={12} style={{ flexShrink: 0 }} />
      <span>Added by <b>{addedBy ? `@${addedBy}` : "Scorred"}</b>{count > 0 && <> · {count} contributor{count === 1 ? "" : "s"}</>}</span>
      <ChevronRight size={11} style={{ flexShrink: 0 }} />
    </Link>
  );
}

export function ContributeSheet({ sku, reviewed, ownPending, onClose }: {
  sku: string; reviewed: boolean; ownPending: boolean; onClose: () => void;
}) {
  const router = useRouter();
  const [confirm, setConfirm] = useState<null | "delete" | "removal">(null);
  const [busy, setBusy] = useState(false);
  const go = (kind: string) => { onClose(); router.push(`/db/${encodeURIComponent(sku)}/contribute?kind=${kind}`); };
  const rows = [
    { kind: "fix", icon: Pencil, label: ownPending ? "Edit details" : "Fix details", desc: "Wrong name, brand, scale, year or other details" },
    { kind: "photos", icon: Camera, label: "Add photos", desc: "Clearer or missing photos of the item" },
    { kind: "info", icon: FileText, label: "Add missing info", desc: "Description, accessories, release details" },
    ...(ownPending ? [] : [
      { kind: "duplicate", icon: Layers, label: "Report duplicate", desc: "This item already exists in the database" },
      { kind: "problem", icon: Flag, label: "Report a problem", desc: "Bootleg, wrong item or inappropriate content" },
    ]),
  ];

  async function removeOwn() {
    setBusy(true);
    try {
      await api.delete(`/catalogue/${encodeURIComponent(sku)}/mine`);
      fireToast("Entry deleted");
      onClose();
      router.replace("/db");
    } catch (e) {
      // 409 — others already use it: offer a removal request instead.
      if (e instanceof Error && /already use/i.test(e.message)) setConfirm("removal");
      else fireToast("Couldn't delete the entry");
    } finally {
      setBusy(false);
    }
  }
  async function requestRemoval() {
    setBusy(true);
    try {
      await api.post(`/catalogue/${encodeURIComponent(sku)}/contributions`, { kind: "removal", note: "Creator asked to remove this entry" });
      fireToast("Removal requested · We’ll let you know once it’s reviewed");
      onClose();
    } catch {
      fireToast("Couldn't send the request");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label="Contribute to this">
      <div onClick={onClose} style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,0.38)" }} />
      <div className="relative w-full sm:rounded-[20px]" style={{ maxWidth: 480, maxHeight: "86%", overflowY: "auto", background: "var(--paper)", borderRadius: "20px 20px 0 0", padding: "8px 0 calc(34px + env(safe-area-inset-bottom))", boxShadow: "0 -4px 24px rgba(0,0,0,0.12)" }}>
        <div style={{ width: 36, height: 4, borderRadius: 2, background: "var(--border-strong)", margin: "8px auto 16px" }} />
        {confirm ? (
          <div style={{ padding: "0 22px", textAlign: "center" }}>
            <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 18, letterSpacing: "-0.02em" }}>{confirm === "removal" ? "Request removal?" : "Delete this entry?"}</div>
            <div style={{ fontSize: 13, color: "var(--ink-faint)", marginTop: 6, lineHeight: 1.5 }}>
              {confirm === "removal"
                ? "Other collectors already use this entry, so it can’t be deleted straight away. We’ll review your request."
                : "It’s removed from the database for everyone. This can’t be undone."}
            </div>
            <Button variant="primary" disabled={busy} style={{ width: "100%", justifyContent: "center", marginTop: 18 }} onClick={confirm === "removal" ? requestRemoval : removeOwn}>
              {confirm === "removal" ? "Request removal" : "Delete entry"}
            </Button>
            <Button variant="secondary" style={{ width: "100%", justifyContent: "center", marginTop: 8 }} onClick={() => setConfirm(null)}>Cancel</Button>
          </div>
        ) : <>
          <div style={{ padding: "0 20px 12px" }}>
            <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 17 }}>{ownPending ? "Your entry" : "Contribute to this"}</div>
            <div style={{ fontSize: 12.5, color: "var(--ink-faint)", marginTop: 3, lineHeight: 1.45 }}>
              {ownPending ? "Pending review — you can still edit or delete it." : `Every contribution is reviewed by Scorred. Accepted ones earn +${reviewed ? 15 : 10} XP and credit on this entry.`}
            </div>
          </div>
          {rows.map((r) => (
            <button key={r.kind} type="button" onClick={() => go(r.kind)} style={{ width: "100%", display: "flex", alignItems: "center", gap: 13, padding: "13px 20px", textAlign: "left", background: "none", border: "none", borderTop: "1px solid var(--border)", cursor: "pointer" }}>
              <div style={{ width: 34, height: 34, borderRadius: 10, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", background: "var(--paper-soft)", color: "var(--ink-mute)" }}><r.icon size={16} /></div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontFamily: "var(--font-body)", fontSize: 14.5, fontWeight: 600, color: "var(--ink)" }}>{r.label}</div>
                <div style={{ fontSize: 11.5, color: "var(--ink-faint)", marginTop: 2 }}>{r.desc}</div>
              </div>
            </button>
          ))}
          {ownPending && (
            <button type="button" onClick={() => setConfirm("delete")} style={{ width: "100%", display: "flex", alignItems: "center", gap: 13, padding: "13px 20px", textAlign: "left", background: "none", border: "none", borderTop: "1px solid var(--border)", cursor: "pointer" }}>
              <div style={{ width: 34, height: 34, borderRadius: 10, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", background: "var(--stamp-red-soft)", color: "var(--stamp-red-ink)" }}><Trash2 size={16} /></div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontFamily: "var(--font-body)", fontSize: 14.5, fontWeight: 600, color: "var(--stamp-red-ink)" }}>Delete entry</div>
                <div style={{ fontSize: 11.5, color: "var(--ink-faint)", marginTop: 2 }}>Only possible while it’s pending review and nobody else uses it</div>
              </div>
            </button>
          )}
        </>}
      </div>
    </div>
  );
}
