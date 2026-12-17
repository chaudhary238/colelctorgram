"use client";

/* Trophy Case (Rewards & Badge System v3, §9.19) — First Start + league badges,
 * featured badge, stats, grid, how-it-works, empty state. Always public; reached
 * from a profile's badge shelf. */

import { useEffect, useState } from "react";
import { BadgeMedal } from "@/components/ShareCards";
import { useParams, useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, Trophy, Info, Share2, X } from "lucide-react";
import { api } from "@/lib/api";
import { Button, SectionLabel } from "@/components/ui";
import {
  SeasonBadge, FirstStartTile, BadgeSheet, BADGE_TIER, BADGE_KIND, groupBadgeSlots,
  type TrophyCaseData, type SeasonBadgeT, type FirstStart, type FeedBadgeT,
} from "@/components/gamification";

const TIER_LABEL: Record<string, string> = { gold: "Gold", silver: "Silver", bronze: "Bronze", finalist: "Finalist" };

// A First Start badge rendered as a FeedBadge descriptor for the shared BadgeSheet.
function fsBadge(fs: FirstStart): FeedBadgeT {
  return { kind: "first_start", code: fs.id, name: fs.name, emoji: fs.emoji };
}

export default function BadgesPage() {
  const router = useRouter();
  const { handle } = useParams<{ handle: string }>();
  const [d, setD] = useState<TrophyCaseData | null>(null);
  const [selected, setSelected] = useState<SeasonBadgeT | null>(null);
  const [fsOpen, setFsOpen] = useState(false);
  // v9 BadgeShare.jsx:440-443 — "You earned a badge" pops once per session per badge.
  const [earnedClosed, setEarnedClosed] = useState(false);
  useEffect(() => { api.get<TrophyCaseData>(`/users/${handle}/badges`).then(setD).catch(() => setD(null)); }, [handle]);
  const fresh = d?.is_me ? d.new_badge ?? null : null;
  const popKey = fresh ? `scorred:badge-earned:${fresh.id}` : "";
  const showEarned = !!fresh && !earnedClosed && typeof window !== "undefined" && !sessionStorage.getItem(popKey);
  const markSeen = () => {
    if (popKey) sessionStorage.setItem(popKey, "1");
    setEarnedClosed(true);
    api.post("/users/me/badges/seen").catch(() => {});
  };
  const shareFresh = () => { markSeen(); if (fresh) router.push(`/share/badge?b=season:${fresh.id}&fresh=1`); };

  const first = d?.user.name.split(" ")[0] ?? "";
  const fs = d?.first_start ?? null;
  const totalCount = (d?.count ?? 0) + (fs ? 1 : 0);
  const topSeason = d?.badges[0];
  // v6 (DV6-02) — featured stats + grouped season shelf.
  const seasonSlots = d ? groupBadgeSlots(fs, d.badges).filter((s) => s.kind === "season") : [];
  const badgeTypes = d ? groupBadgeSlots(fs, d.badges).length : 0; // First Start + distinct season tiers
  const seasonWins = d?.badges.length ?? 0;

  return (
    <div className="w-full max-w-[680px] min-h-screen border-r border-[var(--border)]">
      <div className="sticky top-0 z-10 bg-[var(--paper)] border-b border-[var(--border)]" style={{ display: "flex", alignItems: "center", gap: 10, padding: "12px 14px" }}>
        <button onClick={() => router.back()} aria-label="Back" style={{ display: "flex", padding: 4, marginLeft: -4, cursor: "pointer", color: "var(--ink-soft)" }}>
          <ChevronLeft size={22} />
        </button>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 18, letterSpacing: "-0.02em" }}>Badges</div>
          <div style={{ fontSize: 11.5, color: "var(--ink-faint)" }}>{d ? (d.is_me ? "Your trophy case" : `${first}’s trophy case`) : ""}</div>
        </div>
        {/* v9 :451-452 — red Share (own, at least one badge). */}
        {d?.is_me && totalCount > 0 && (
          <button type="button" onClick={() => router.push(`/share/badge?b=${fs ? "first_start" : `season:${d.badges[0].id}`}`)} aria-label="Share a badge"
            style={{ height: 34, padding: "0 12px", borderRadius: 10, border: "none", background: "var(--stamp-red)", color: "#fff", display: "flex", alignItems: "center", gap: 6, fontFamily: "var(--font-body)", fontSize: 13, fontWeight: 700, cursor: "pointer", boxShadow: "0 2px 8px rgba(255,36,66,.3)" }}>
            <Share2 size={15} />Share
          </button>
        )}
      </div>

      {!d ? (
        <div style={{ padding: "48px 20px", textAlign: "center", color: "var(--ink-faint)" }}>Loading…</div>
      ) : (
        <div style={{ padding: 16 }}>
          {/* v9 :455-464 — "You earned a {badge}" banner. */}
          {fresh && (
            <div style={{ display: "flex", alignItems: "center", gap: 11, padding: "11px 12px", borderRadius: 14, marginBottom: 14, background: "var(--stamp-red-soft)", border: "1.5px solid var(--stamp-red)" }}>
              <SeasonBadge badge={fresh} size={38} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13.5, fontWeight: 700, color: "var(--ink)" }}>You earned a {TIER_LABEL[fresh.tier] ?? "Season"} Badge</div>
                <div style={{ fontSize: 11.5, color: "var(--ink-mute)", marginTop: 1 }}>Show it off on Scorred or Instagram</div>
              </div>
              <button type="button" onClick={shareFresh} style={{ height: 30, padding: "0 13px", borderRadius: 999, border: "none", background: "var(--stamp-red)", color: "#fff", fontSize: 12.5, fontWeight: 700, cursor: "pointer", fontFamily: "var(--font-body)" }}>Share</button>
            </div>
          )}
          {totalCount === 0 ? (
            <div style={{ textAlign: "center", padding: "40px 24px", color: "var(--ink-faint)" }}>
              <div style={{ display: "flex", justifyContent: "center", marginBottom: 14 }}>
                <span style={{ width: 56, height: 56, borderRadius: "50%", background: "var(--bone)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--ink-ghost)" }}>
                  <Trophy size={26} />
                </span>
              </div>
              <div style={{ fontSize: 15, fontWeight: 700, color: "var(--ink)" }}>No badges yet</div>
              {/* v8 Rewards.jsx:445 — verbatim. */}
              <div style={{ fontSize: 13, marginTop: 6, lineHeight: 1.5 }}>{d.is_me ? "Finish in a weekly league to earn your first badge." : `${first} hasn't earned any badges yet.`}</div>
              {d.is_me && <div style={{ marginTop: 16, display: "flex", justifyContent: "center" }}><Button size="sm" variant="dark" icon={<Trophy size={15} />} onClick={() => router.push("/leaderboard")}>See leaderboard</Button></div>}
            </div>
          ) : (
            <>
              {/* featured badge — First Start takes precedence (v3 §2.1/§3) */}
              {fs ? (
                <button onClick={() => setFsOpen(true)} style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", width: "100%", padding: "22px 16px", borderRadius: 18, border: "1px solid var(--border)", background: "var(--paper-soft)", cursor: "pointer" }}>
                  <FirstStartTile code={fs.id} size={76} />
                  <div style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 21, letterSpacing: "-0.01em", marginTop: 13 }}>{fs.name}</div>
                  {/* v8 Rewards.jsx:457,475 */}
                  <div style={{ fontSize: 12, color: "var(--ink-faint)", marginTop: 4 }}>Permanent · never expires</div>
                  <div style={{ display: "flex", gap: 28, marginTop: 16 }}>
                    <Stat n={badgeTypes} label="Badge types" />
                    <Stat n={seasonWins} label="Season wins" />
                  </div>
                </button>
              ) : topSeason && (() => {
                const m = BADGE_TIER[topSeason.tier] ?? BADGE_TIER.finalist;
                const k = BADGE_KIND[topSeason.kind] ?? BADGE_KIND.weekly;
                return (
                  <button onClick={() => setSelected(topSeason)} style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", width: "100%", padding: "22px 16px", borderRadius: 18, border: "1px solid var(--border)", background: "var(--paper-soft)", cursor: "pointer" }}>
                    <SeasonBadge badge={topSeason} size={76} />
                    <div style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 21, letterSpacing: "-0.01em", marginTop: 13 }}>{topSeason.title}</div>
                    <div style={{ fontSize: 12, color: "var(--ink-faint)", marginTop: 4 }}>{k.label} · {topSeason.period} · {m.label}</div>
                    {/* v8 Rewards.jsx:476-485 — stats are ALWAYS Badge types + Season wins, gap 28. */}
                    <div style={{ display: "flex", gap: 28, marginTop: 16 }}>
                      <Stat n={badgeTypes} label="Badge types" />
                      <Stat n={seasonWins} label="Season wins" />
                    </div>
                  </button>
                );
              })()}

              {/* Permanent badges — full-width rows → BadgeSheet (v8 Rewards.jsx:491-511) */}
              {fs && (
                <>
                  <div style={{ marginTop: 22, marginBottom: 10 }}><SectionLabel>Permanent</SectionLabel></div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    <button onClick={() => setFsOpen(true)} style={{
                      display: "flex", alignItems: "center", gap: 12, padding: "13px 15px", width: "100%",
                      borderRadius: 14, border: "1px solid var(--border)", background: "var(--paper)",
                      cursor: "pointer", textAlign: "left",
                    }}>
                      <FirstStartTile code={fs.id} size={40} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 14, fontWeight: 700, color: "var(--ink)" }}>{fs.name}</div>
                        <div style={{ fontSize: 11.5, color: "var(--ink-faint)", marginTop: 2 }}>Permanent · never expires</div>
                      </div>
                      <ChevronRight size={15} style={{ color: "var(--ink-ghost)", flexShrink: 0 }} />
                    </button>
                  </div>
                </>
              )}

              {/* Season badges — horizontal centered tier tiles (v8 Rewards.jsx:513-547);
                  tap keeps our SeasonBadgeModal w/ PNG export (ours-extra). */}
              {seasonSlots.length > 0 && (
                <>
                  <div style={{ marginTop: 22, marginBottom: 10 }}><SectionLabel>Season Badges</SectionLabel></div>
                  <div style={{ display: "flex", gap: 10, justifyContent: "center" }}>
                    {seasonSlots.map((slot) => {
                      const b = slot.badge;
                      const tier = b.tier || "finalist";
                      return (
                        <button key={slot.key} onClick={() => setSelected(b)} style={{
                          display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center",
                          padding: "14px 0", borderRadius: 14, border: "1px solid var(--border)",
                          background: "var(--paper)", cursor: "pointer", position: "relative", flex: "1 1 0", minWidth: 0,
                        }}>
                          <div style={{ position: "relative", display: "inline-flex" }}>
                            <SeasonBadge badge={b} size={56} />
                            {slot.count > 1 && (
                              <span style={{ position: "absolute", top: -4, right: -4, minWidth: 18, height: 18, borderRadius: 999, background: "var(--stamp-red)", color: "#fff", fontSize: 10, fontWeight: 800, display: "flex", alignItems: "center", justifyContent: "center", padding: "0 4px", border: "2px solid var(--paper)" }}>{slot.count}</span>
                            )}
                          </div>
                          <div style={{ fontSize: 13, fontWeight: 700, color: "var(--ink)", marginTop: 10 }}>{TIER_LABEL[tier] ?? "Season"}</div>
                          <div style={{ fontSize: 11, color: "var(--ink-faint)", marginTop: 2 }}>{slot.count} badge{slot.count === 1 ? "" : "s"} · season</div>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

              {/* how it works — v8 Rewards.jsx:553 verbatim */}
              <div style={{ marginTop: 22, padding: "14px 15px", borderRadius: 14, background: "var(--bone)", display: "flex", gap: 11 }}>
                <Info size={17} style={{ color: "var(--ink-mute)", flexShrink: 0, marginTop: 1 }} />
                <div style={{ fontSize: 12.5, color: "var(--ink-soft)", lineHeight: 1.55 }}>
                  Tap any badge to learn more. Permanent badges never expire. Season badges are earned when weekly leagues end — they&apos;re yours forever once earned.
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {selected && <SeasonBadgeModal badge={selected} onClose={() => setSelected(null)}
        onShare={d?.is_me ? () => router.push(`/share/badge?b=season:${selected.id}`) : undefined} />}
      {fsOpen && fs && <BadgeSheet badge={fsBadge(fs)} onClose={() => setFsOpen(false)}
        onShare={d?.is_me ? () => router.push("/share/badge?b=first_start") : undefined} />}
      {showEarned && fresh && <BadgeEarnedSheet badge={fresh} onShare={shareFresh} onLater={markSeen} />}
    </div>
  );
}

function Stat({ n, label }: { n: number; label: string }) {
  return (
    <div style={{ textAlign: "center" }}>
      <div style={{ fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: 18, color: "var(--ink)" }}>{n.toLocaleString("en-IN")}</div>
      <div style={{ fontSize: 10.5, color: "var(--ink-faint)", letterSpacing: "0.06em", marginTop: 2, textTransform: "uppercase" }}>{label}</div>
    </div>
  );
}

function SeasonBadgeModal({ badge, onClose, onShare }: { badge: SeasonBadgeT; onClose: () => void; onShare?: () => void }) {
  const m = BADGE_TIER[badge.tier] ?? BADGE_TIER.finalist;
  const k = BADGE_KIND[badge.kind] ?? BADGE_KIND.weekly;
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 50, display: "flex", alignItems: "center", justifyContent: "center", padding: 24, background: "rgba(15,23,42,0.55)" }}>
      <div onClick={(e) => e.stopPropagation()} style={{ position: "relative", width: "100%", maxWidth: 340, display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", padding: "34px 24px 24px", borderRadius: 22, background: "var(--paper)", boxShadow: "var(--shadow-3)" }}>
        <button onClick={onClose} aria-label="Close" style={{ position: "absolute", top: 12, right: 12, display: "flex", padding: 6, cursor: "pointer", color: "var(--ink-faint)", background: "none", border: "none" }}>
          <X size={20} />
        </button>
        <SeasonBadge badge={badge} size={104} />
        <div style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 23, letterSpacing: "-0.01em", marginTop: 16 }}>{badge.title}</div>
        <div style={{ fontSize: 12.5, color: "var(--ink-faint)", marginTop: 4 }}>{k.label} · {badge.period}</div>
        <div style={{ marginTop: 10, fontSize: 11, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: m.ring, border: `1px solid ${m.ring}`, borderRadius: 999, padding: "3px 10px" }}>{m.label}</div>
        <div style={{ marginTop: 14, fontFamily: "var(--font-mono)", fontSize: 14, fontWeight: 700, color: "var(--verified-teal)" }}>+{badge.bonus_xp} bonus XP</div>
        {onShare && (
          <button type="button" onClick={() => { onClose(); onShare(); }} style={{ marginTop: 20, width: "100%", height: 46, borderRadius: 12, border: "none", background: "var(--stamp-red)", color: "#fff", fontFamily: "var(--font-body)", fontWeight: 700, fontSize: 14.5, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
            <Share2 size={16} />Share achievement
          </button>
        )}
      </div>
    </div>
  );
}

/* v9 BadgeEarnedSheet — the red "You earned a badge." pop-up (our brand red, Geist,
   a Lucide medal instead of the emoji). Share it → the Share badge screen ("I just
   earned it."); Later just closes. Both mark your badges seen. */
function BadgeEarnedSheet({ badge, onShare, onLater }: { badge: SeasonBadgeT; onShare: () => void; onLater: () => void }) {
  const m = BADGE_TIER[badge.tier] ?? BADGE_TIER.finalist;
  return (
    <div onClick={onLater} className="fixed inset-0 z-[70] flex items-end justify-center" style={{ background: "rgba(20,17,15,.72)" }} role="dialog" aria-modal="true" aria-label="You earned a badge">
      <div onClick={(e) => e.stopPropagation()} style={{ width: "100%", maxWidth: 480, background: "var(--stamp-red)", color: "#fff", borderRadius: "22px 22px 0 0", padding: "10px 20px calc(30px + env(safe-area-inset-bottom))", boxSizing: "border-box", animation: "sheetUp 380ms cubic-bezier(.22,1,.36,1)" }}>
        <div style={{ width: 36, height: 4, borderRadius: 2, background: "rgba(255,255,255,.4)", margin: "0 auto 18px" }} />
        <div style={{ fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: 10.5, letterSpacing: "0.16em", textTransform: "uppercase", color: "rgba(255,255,255,.85)" }}>New badge</div>
        <div style={{ fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 46, lineHeight: 0.9, letterSpacing: "-0.03em", textTransform: "uppercase", marginTop: 6 }}>You earned<br />a badge.</div>
        <div style={{ display: "flex", alignItems: "center", gap: 14, marginTop: 18, padding: "4px 0" }}>
          <BadgeMedal abs px={64} tierId="rookie" b={{ type: "season", tier: badge.tier || "finalist", kind: badge.kind, period: badge.period, bonus_xp: badge.bonus_xp }} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 19, letterSpacing: "-0.02em" }}>{TIER_LABEL[badge.tier] ?? "Season"} Badge</div>
            <div style={{ fontSize: 12.5, color: "rgba(255,255,255,.85)", marginTop: 2, lineHeight: 1.35 }}>{m.label} · Weekly league · {badge.period}</div>
            <div style={{ fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: 12, color: "#FEF3C7", marginTop: 5 }}>+{badge.bonus_xp} bonus XP added</div>
          </div>
        </div>
        <button type="button" onClick={onShare} style={{ width: "100%", height: 48, marginTop: 16, border: 0, borderRadius: 13, cursor: "pointer", background: "#14110F", color: "#fff", fontFamily: "var(--font-body)", fontSize: 15, fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
          <Share2 size={17} />Share it
        </button>
        <button type="button" onClick={onLater} style={{ width: "100%", height: 42, marginTop: 6, border: 0, borderRadius: 13, cursor: "pointer", background: "transparent", color: "#fff", fontFamily: "var(--font-body)", fontSize: 14, fontWeight: 600 }}>Later</button>
      </div>
    </div>
  );
}
