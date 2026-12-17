"use client";

import { useState } from "react";
import { Link2, Ban, Flag, Check } from "lucide-react";
import { api } from "@/lib/api";
import { Avatar, Button } from "@/components/ui";
import { fireToast } from "@/components/gamification";

/* v3's 6 display reasons mapped onto the backend's 4 (spam|harassment|counterfeit|other);
   the full label rides along as `detail` so moderators keep the nuance. */
const REPORT_REASONS: { label: string; reason: string }[] = [
  { label: "Fake / impersonation", reason: "impersonation" },
  { label: "Counterfeit / replica listings", reason: "counterfeit" },
  { label: "Scam or fraud attempt", reason: "scam" },
  { label: "Harassment or abuse", reason: "harassment" },
  { label: "Spam", reason: "spam" },
  { label: "Other", reason: "other" },
];

type Stage = "menu" | "report" | "block";

export function ProfileMoreMenu({
  targetId, targetHandle, targetName, avatarUrl, onClose, onBlocked,
}: {
  targetId: string;
  targetHandle: string;
  targetName: string;
  avatarUrl: string | null;
  onClose: () => void;
  onBlocked: () => void;
}) {
  const [stage, setStage] = useState<Stage>("menu");
  const [reason, setReason] = useState<string | null>(null);
  // design_v8 (Chat.jsx report sheet) — a report needs a description too; submit stays
  // disabled until BOTH a reason is picked AND the note is non-empty (canSubmitReport).
  const [note, setNote] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  const canSubmitReport = Boolean(reason) && note.trim().length > 0;

  function copyLink() {
    const url = `${window.location.origin}/profile/${targetHandle}`;
    navigator.clipboard?.writeText(url).catch(() => {});
    onClose();
    // v8 ProfileView:92 — the copy confirms itself.
    fireToast("Profile link copied");
  }

  async function doBlock() {
    if (busy) return;
    setBusy(true);
    try {
      await api.post(`/blocks?target_id=${targetId}`);
      onBlocked();
      onClose();
    } catch {
      setBusy(false);
    }
  }

  async function doReport() {
    if (!canSubmitReport || busy) return;
    setBusy(true);
    const picked = REPORT_REASONS.find((r) => r.label === reason)!;
    try {
      await api.post(`/reports`, {
        target_type: "user",
        target_id: targetId,
        reason: picked.reason,
        // The description rides along after the display label so moderators see both.
        detail: `${picked.label} — ${note.trim()}`,
      });
      setSent(true);
      // v8 ProfileView:45-53 — inline confirm holds ~1.1s, then the sheet closes
      // AND a toast lands so the confirmation survives the overlay.
      setTimeout(() => {
        onClose();
        fireToast("Report submitted — thank you");
      }, 1100);
    } catch {
      setBusy(false);
    }
  }

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center"
      style={{ background: "rgba(0,0,0,0.38)" }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm bg-[var(--paper)] rounded-t-2xl sm:rounded-2xl sm:mb-4"
        style={{ boxShadow: "0 -4px 24px rgba(0,0,0,0.12)", padding: "8px 0 28px" }}
      >
        {/* v8 ProfileView:89,120,162 — the grab handle sits 18px above the menu
            rows but flush (0) above the report/block headers, which carry their
            own top padding. */}
        <div style={{ width: 36, height: 4, borderRadius: 2, background: "var(--border-strong)", margin: stage === "menu" ? "8px auto 18px" : "8px auto 0" }} />

        {/* ── Main menu ── */}
        {stage === "menu" && (
          <div>
            {[
              { icon: <Link2 size={18} />, label: "Copy profile link", danger: false, onClick: copyLink },
              { icon: <Ban size={18} />, label: `Block @${targetHandle}`, danger: false, onClick: () => setStage("block") },
              { icon: <Flag size={18} />, label: `Report @${targetHandle}`, danger: true, onClick: () => { setReason(null); setNote(""); setStage("report"); } },
            ].map((item) => (
              <button
                key={item.label}
                onClick={item.onClick}
                className="w-full flex items-center gap-3.5 px-5 py-3.5 cursor-pointer"
                style={{ background: "none", border: "none", color: item.danger ? "var(--stamp-red-ink)" : "var(--ink)" }}
              >
                <span style={{ width: 38, height: 38, borderRadius: 11, display: "flex", alignItems: "center", justifyContent: "center", background: item.danger ? "var(--rose-tint-bg)" : "var(--paper-soft)", color: "inherit" }}>
                  {item.icon}
                </span>
                <span style={{ fontFamily: "var(--font-body)", fontWeight: 500, fontSize: 15 }}>{item.label}</span>
              </button>
            ))}
          </div>
        )}

        {/* ── Report ── */}
        {stage === "report" && (
          <div>
            <div style={{ padding: "16px 20px 10px" }}>
              <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 17 }}>Report @{targetHandle}</div>
              <div style={{ fontSize: 13, color: "var(--ink-faint)", marginTop: 3 }}>Why are you reporting this account?</div>
            </div>
            {sent ? (
              <div className="flex flex-col items-center gap-2.5" style={{ padding: "24px 0 8px" }}>
                <div style={{ width: 48, height: 48, borderRadius: "50%", background: "var(--paper-soft)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <Check size={24} style={{ color: "var(--forest)" }} />
                </div>
                <div style={{ fontSize: 14, fontWeight: 600 }}>Report submitted</div>
                <div style={{ fontSize: 12.5, color: "var(--ink-faint)" }}>We&apos;ll review this within 24 hrs</div>
              </div>
            ) : (
              <>
                {REPORT_REASONS.map((r) => (
                  <button
                    key={r.label}
                    onClick={() => setReason(r.label)}
                    className="w-full flex items-center justify-between cursor-pointer"
                    style={{ padding: "13px 20px", background: "none", border: "none", borderBottom: "1px solid var(--border)" }}
                  >
                    <span style={{ fontFamily: "var(--font-body)", fontSize: 14.5, color: "var(--ink)", fontWeight: reason === r.label ? 600 : 400 }}>{r.label}</span>
                    {reason === r.label && <Check size={16} style={{ color: "var(--stamp-red-ink)" }} />}
                  </button>
                ))}
                {/* v8 — the what-happened note (300 chars, mono counter). Required. */}
                <div style={{ padding: "12px 20px 0" }}>
                  <div style={{ fontSize: 11.5, color: "var(--ink-faint)", marginBottom: 6 }}>Tell us what happened</div>
                  <textarea
                    value={note}
                    onChange={(e) => setNote(e.target.value.slice(0, 300))}
                    rows={3}
                    placeholder="Describe the issue — what was said or done, and when."
                    style={{ width: "100%", boxSizing: "border-box", padding: "10px 12px", borderRadius: 11, border: "1px solid var(--border-strong)", background: "var(--paper-soft)", fontFamily: "var(--font-body)", fontSize: 14, lineHeight: 1.5, color: "var(--ink)", outline: "none", resize: "none" }}
                  />
                  <div style={{ display: "flex", justifyContent: "flex-end", fontFamily: "var(--font-mono)", fontSize: 11, color: note.length > 260 ? "var(--stamp-red-ink)" : "var(--ink-ghost)", marginTop: 4 }}>{note.length}/300</div>
                </div>
                <div style={{ padding: "10px 20px 0" }}>
                  <Button variant="primary" style={{ width: "100%", justifyContent: "center" }} disabled={!canSubmitReport || busy} onClick={doReport}>
                    Submit report
                  </Button>
                </div>
              </>
            )}
          </div>
        )}

        {/* ── Block confirm ── */}
        {stage === "block" && (
          <div>
            <div style={{ padding: "20px 20px 6px", textAlign: "center" }}>
              <Avatar name={targetName} photo={avatarUrl} size={56} />
              <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 17, marginTop: 12 }}>Block @{targetHandle}?</div>
              <div style={{ fontSize: 13, color: "var(--ink-faint)", marginTop: 6, lineHeight: 1.55, maxWidth: 280, marginLeft: "auto", marginRight: "auto" }}>
                They won&apos;t be able to see your profile, listings or messages. You can unblock them anytime from Settings.
              </div>
            </div>
            <div className="flex flex-col gap-2" style={{ padding: "18px 20px 0" }}>
              <Button variant="primary" style={{ width: "100%", justifyContent: "center", background: "var(--stamp-red)", borderColor: "var(--stamp-red)" }} disabled={busy} onClick={doBlock}>
                Block @{targetHandle}
              </Button>
              {/* v8 ProfileView:175-178 — Cancel dismisses the whole overlay,
                  it does not step back to the menu. */}
              <Button variant="secondary" style={{ width: "100%", justifyContent: "center" }} onClick={onClose}>
                Cancel
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
