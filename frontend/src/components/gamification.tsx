"use client";

/* ──────────────────────────────────────────────────────────────────────────
 * Gamification UI (Rewards & Badge System v3, §9.17–9.19) — web port of the
 * design Rewards screens. Mechanics + numbers come from the backend
 * (/rewards, /users/{h}/rank|badges); this module owns only the visual tokens,
 * keyed by the ids the API returns.
 *
 * v3 = two badge types: First Start (permanent, team-assigned — Founding Member /
 * Early Believer / Pioneer) and XP/Season (rank badge + weekly league badges).
 * The archetype / contribution-mix system and the monthly board were removed.
 * ────────────────────────────────────────────────────────────────────────── */

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import {
  Box, Sparkles, Medal, Gem, Flame, Crown, Star, Camera, Heart,
  User, Shield, Calendar, MessageCircle, Gift, Zap, Database,
  PlusCircle, CheckCircle2, Lock, ChevronRight, Share2, type LucideIcon,
} from "lucide-react";
import { api } from "@/lib/api";

/* ── API payload types ──────────────────────────────────────────────────── */
export interface TierInfo { id: string; name: string; at: number }
export interface RankProgress { tier: TierInfo; next: TierInfo | null; index: number; total: number; pct: number; need: number }
export interface FirstStart { id: string; name: string; emoji: string; frame: boolean; description: string }
/* The single badge shown next to an author in feed/leaderboard (v3 §3). */
export interface FeedBadgeT { kind: "first_start" | "rank"; code: string; name: string; emoji: string | null }
export interface EarnAction { id: string; label: string; xp: number; icon: string; freq: string; cap: number | null; note?: string | null; progress?: { done: number; total: number } }
export interface RewardsSummary {
  xp: number; xp_week: number; rank: RankProgress; earn_actions: EarnAction[];
  checkin: { claimed: boolean; xp: number; streak: number };
  referral: { code: string; count: number; xp: number };
}
export interface RankCardData {
  xp: number; xp_week: number; rank: RankProgress; first_start: FirstStart | null;
  user: { handle: string; name: string; avatar_url: string | null }; is_me: boolean;
}
export interface LbRow {
  key: string; handle: string; name: string; avatar_url: string | null;
  points: number; tier_id: string; tier_name: string; badge: FeedBadgeT; is_me: boolean;
}
export interface Standing { rank: number; points: number; tier_id: string; tier_name: string; badge: FeedBadgeT }
export interface SeasonBadgeT { id: string; tier: string; kind: string; period: string; title: string; bonus_xp: number; awarded_at?: string | null }
export interface TrophyCaseData {
  first_start: FirstStart | null; count: number; bonus_xp_total: number; badges: SeasonBadgeT[];
  user: { handle: string; name: string; avatar_url: string | null }; is_me: boolean;
  /** v9 — owner only: the newest season badge you haven't seen yet. */
  new_badge?: SeasonBadgeT | null;
}

/* ── Rank ladder (mirrors REWARD_TIERS in services/gamification.py) ──────── */
export const REWARD_TIERS: TierInfo[] = [
  { id: "rookie", name: "Rookie", at: 0 },
  { id: "hunter", name: "Hunter", at: 300 },
  { id: "collector", name: "Collector", at: 1000 },
  { id: "curator", name: "Curator", at: 3000 },
  { id: "archivist", name: "Archivist", at: 7500 },
  { id: "legend", name: "Legend", at: 15000 },
  { id: "icon", name: "Icon", at: 30000 },
];
export function rankOf(xp: number): TierInfo {
  let t = REWARD_TIERS[0];
  for (const r of REWARD_TIERS) if (xp >= r.at) t = r;
  return t;
}

/* ── Visual tokens (keyed by API ids) ───────────────────────────────────── */
export const TIER_VIS: Record<string, { color: string; Icon: LucideIcon }> = {
  rookie:    { color: "var(--ink-mute)",        Icon: Box },
  hunter:    { color: "var(--forest)",          Icon: Sparkles },
  collector: { color: "var(--verified-teal)",   Icon: Medal },
  curator:   { color: "var(--plum)",            Icon: Gem },
  archivist: { color: "var(--grail-gold-deep)", Icon: Flame },
  legend:    { color: "var(--stamp-red)",       Icon: Crown },
  icon:      { color: "var(--ink)",             Icon: Star },
};
/* First Start badge tokens (v3 §6.1). `frame` mirrors the backend — Pioneer &
   Early Believer get the gold avatar frame; Founding Member keeps the pill. */
export const FIRST_START_VIS: Record<string, { color: string; emoji: string; label: string }> = {
  founding:       { color: "var(--ink)",       emoji: "⭐", label: "Founding Member" },
  early_believer: { color: "var(--forest)",    emoji: "🌱", label: "Early Believer" },
  pioneer:        { color: "var(--plum)",      emoji: "🔥", label: "Pioneer" },
};
/* Keyed by the ICON NAMES the API sends (EARN_RULES in services/gamification.py
   serializes `icon: "user" | "gift" | …`), NOT by action ids — keying by id made
   every row fall through to the Zap fallback (DV8 audit §12#6). */
const EARN_ICON: Record<string, LucideIcon> = {
  user: User, gift: Gift, database: Database, plus: PlusCircle, check: CheckCircle2,
  camera: Camera, star: Star, shield: Shield, calendar: Calendar,
  comment: MessageCircle, heart: Heart, zap: Zap,
};
/* Season-badge emoji medals by tier (v6 DV6-02 — replaces the Lucide Medal). */
export const TIER_MEDAL: Record<string, string> = {
  gold: "🥇", silver: "🥈", bronze: "🥉", finalist: "🏅",
};
export const BADGE_TIER: Record<string, { fill: string; ink: string; ring: string; label: string }> = {
  gold:     { fill: "#F0C04A", ink: "#5A3D00", ring: "#CE991C", label: "1st place" },
  silver:   { fill: "#C6CCD4", ink: "#3D434C", ring: "#9BA3AD", label: "2nd place" },
  bronze:   { fill: "#D49A66", ink: "#4A2C12", ring: "#B27B43", label: "3rd place" },
  finalist: { fill: "var(--bone)", ink: "var(--verified-teal)", ring: "var(--verified-teal)", label: "Top 10" },
};
/* v3 §9 — the weekly league is the only badge-minting cycle. */
export const BADGE_KIND: Record<string, { Icon: LucideIcon; label: string }> = {
  weekly: { Icon: Medal, label: "Weekly league" },
};
export const MEDALS = ["var(--grail-gold)", "#A6A8AC", "#C08552"];

/* Gold avatar frame (v3 §2.2). */
export const FRAME_GOLD = "#E8A33D";
export const FRAME_HALO = "#FEF3C7";

/* Pioneer & Early Believer ring their avatar gold (v8 Cards.jsx :319 avatarFrame);
   Founding Member keeps the pill only. Style for a round wrapper span. */
export const hasGoldFrame = (b: FeedBadgeT | null | undefined) =>
  !!b && b.kind === "first_start" && (b.code === "pioneer" || b.code === "early_believer");
export const goldFrameRing: React.CSSProperties = {
  borderRadius: "50%",
  boxShadow: `0 0 0 2px ${FRAME_HALO}, 0 0 0 3.5px ${FRAME_GOLD}`,
};

const fmt = (n: number) => n.toLocaleString("en-IN");

/* ── Toast shell (v8 Nav.jsx:52-57 flashToast + :260-277 Toast) ──────────────
   Imperative, appended to <body> so a toast outlives a client-side route change.
   1-line = ink pill (11px 18px, r999, centered); 2-line = r16 card, LEFT-aligned,
   fw600 title + 11.5/500 sub at 0.72. Entry is the shared `pop` keyframe
   (globals.css) over 240ms ease-spring. Bottom offset must clear the mobile
   BottomNav — lg:hidden, so <1024px sits above the 88px bar + safe area. */
function spawnToast(twoLine: boolean): HTMLDivElement {
  const el = document.createElement("div");
  el.setAttribute("role", "status");
  const lg = window.matchMedia("(min-width: 1024px)").matches;
  el.style.cssText = [
    "position:fixed", "left:50%",
    `bottom:${lg ? "28px" : "calc(88px + env(safe-area-inset-bottom))"}`,
    "transform:translateX(-50%)", "z-index:80",
    `padding:${twoLine ? "10px 18px 11px" : "11px 18px"}`,
    `border-radius:${twoLine ? "16px" : "999px"}`,
    "background:var(--ink)", "color:var(--paper)",
    "font-family:var(--font-body)", "font-size:13px", "font-weight:500",
    `text-align:${twoLine ? "left" : "center"}`,
    "box-shadow:var(--shadow-3)", "max-width:min(90vw,340px)",
    "animation:pop 240ms var(--ease-spring)",
    "transition:opacity 200ms ease", "pointer-events:none",
  ].join(";");
  return el;
}
function expireToast(el: HTMLDivElement, ms: number) {
  setTimeout(() => {
    el.style.opacity = "0";
    setTimeout(() => el.remove(), 250);
  }, ms);
}

/* ── fireXpToast — imperative "+N XP" toast (v6 DV6-04) ──────────────────────
   The gold "+N" treatment is OUR deliberate extension over v8's plain ink toast. */
export function fireXpToast(xp: number, label = "XP earned") {
  if (typeof document === "undefined" || xp <= 0) return;
  const el = spawnToast(false);
  el.style.display = "flex";
  el.style.alignItems = "center";
  el.style.gap = "8px";
  el.innerHTML = `<span style="font-family:var(--font-mono);font-weight:800;color:var(--grail-gold)">+${xp}</span><span>${label}</span>`;
  document.body.appendChild(el);
  expireToast(el, 2400);
}

/* ── fireToast — v8 flashToast(text, sub): optional smaller second line.
   `action` adds a tappable button and holds the toast long enough to reach it. ── */
export function fireToast(
  message: string,
  sub?: string,
  action?: { label: string; onClick: () => void },
) {
  if (typeof document === "undefined" || !message) return;
  const el = spawnToast(!!sub);
  const text = action ? document.createElement("div") : el;
  const title = document.createElement("div");
  title.style.cssText = `font-weight:${sub ? 600 : 500}`;
  title.textContent = message;
  text.appendChild(title);
  if (sub) {
    const s = document.createElement("div");
    s.style.cssText = "font-size:11.5px;font-weight:500;opacity:0.72;margin-top:2px";
    s.textContent = sub;
    text.appendChild(s);
  }
  if (action) {
    el.style.display = "flex";
    el.style.alignItems = "center";
    el.style.gap = "16px";
    el.style.pointerEvents = "auto";
    el.appendChild(text);
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = action.label;
    button.style.cssText = "flex-shrink:0;background:none;border:none;padding:4px 0;color:inherit;font:inherit;font-weight:700;text-decoration:underline;cursor:pointer";
    button.addEventListener("click", () => {
      el.remove();
      action.onClick();
    });
    el.appendChild(button);
  }
  document.body.appendChild(el);
  expireToast(el, action ? 6000 : sub ? 3200 : 2400);
}

/* ── TierBadge — coloured rank tile (rounded square) ────────────────────── */
export function TierBadge({ tierId, size = 40, locked = false }: { tierId: string; size?: number; locked?: boolean }) {
  const t = TIER_VIS[tierId] ?? TIER_VIS.rookie;
  // v8 Rewards.jsx:16 — locked tiles show a PADLOCK, not the dimmed tier icon.
  const Icon = locked ? Lock : t.Icon;
  return (
    <div style={{
      width: size, height: size, borderRadius: size * 0.3, flexShrink: 0, position: "relative", overflow: "hidden",
      display: "flex", alignItems: "center", justifyContent: "center",
      background: locked ? "var(--bone)" : t.color, color: locked ? "var(--ink-ghost)" : "var(--paper)",
      boxShadow: locked ? "none" : `0 2px 8px ${t.color}55, inset 0 1px 0 rgba(255,255,255,0.35)`,
    }}>
      {!locked && <span style={{ position: "absolute", top: "-30%", left: "-10%", width: "70%", height: "70%", borderRadius: "50%", background: "rgba(255,255,255,0.28)", filter: "blur(2px)" }} />}
      <Icon size={Math.round(size * 0.5)} strokeWidth={2} style={{ position: "relative" }} />
    </div>
  );
}

/* ── FirstStartTile — rounded square with emoji (v3 §1: emoji square shape) ─ */
export function FirstStartTile({ code, size = 40 }: { code: string; size?: number }) {
  const v = FIRST_START_VIS[code] ?? FIRST_START_VIS.founding;
  return (
    <div style={{
      width: size, height: size, borderRadius: size * 0.3, flexShrink: 0,
      display: "flex", alignItems: "center", justifyContent: "center",
      background: v.color, boxShadow: `0 2px 8px ${v.color}44, inset 0 1px 0 rgba(255,255,255,0.3)`,
      fontSize: Math.round(size * 0.5), lineHeight: 1,
    }}>
      <span>{v.emoji}</span>
    </div>
  );
}

/* ── SeasonBadge — circular metal medallion with an emoji medal (v6 DV6-02) ── */
export function SeasonBadge({ badge, size = 40 }: { badge: SeasonBadgeT; size?: number }) {
  const m = BADGE_TIER[badge.tier] ?? BADGE_TIER.finalist;
  const medal = TIER_MEDAL[badge.tier] ?? "🏅";
  return (
    <div title={`${badge.title} · ${badge.period}`} style={{
      width: size, height: size, borderRadius: "50%", flexShrink: 0, position: "relative",
      display: "flex", alignItems: "center", justifyContent: "center", background: m.fill,
      boxShadow: `inset 0 0 0 ${Math.max(1.5, size * 0.055)}px ${m.ring}, 0 1px 5px ${m.ring}55`,
    }}>
      <span style={{ position: "absolute", top: "8%", left: "14%", width: "46%", height: "38%", borderRadius: "50%", background: "rgba(255,255,255,0.4)", filter: "blur(1px)" }} />
      <span style={{ position: "relative", fontSize: Math.round(size * 0.55), lineHeight: 1 }}>{medal}</span>
    </div>
  );
}

/* ── AvatarFrame — gold ring for Pioneers & Early Believers (v3 §2.2) ────────
   Self-fetches like the shelf; renders an absolutely-positioned gold ring over
   the profile avatar. Founding Members get no frame (their pill is the treatment).
   Mount inside the avatar's `position:relative` wrapper. */
export function AvatarFrame({ handle }: { handle: string }) {
  const [fs, setFs] = useState<FirstStart | null>(null);
  useEffect(() => {
    api.get<RankCardData>(`/users/${handle}/rank`).then((d) => setFs(d.first_start)).catch(() => setFs(null));
  }, [handle]);
  if (!fs?.frame) return null;
  return (
    <span aria-hidden style={{
      position: "absolute", inset: -4, borderRadius: "50%", pointerEvents: "none",
      border: `3px solid ${FRAME_GOLD}`, boxShadow: `0 0 0 2px ${FRAME_HALO}, 0 0 0 5px ${FRAME_GOLD}`,
    }} />
  );
}

/* ── TopSeasonBadge — the user's #1 season badge as an avatar-corner medallion ──
   Self-fetches like BadgeShelf; null when the user has no league badge yet. */
export function TopSeasonBadge({ handle, size = 26 }: { handle: string; size?: number }) {
  const [badge, setBadge] = useState<SeasonBadgeT | null>(null);
  useEffect(() => {
    api.get<TrophyCaseData>(`/users/${handle}/badges`)
      .then((d) => setBadge(d.badges?.[0] ?? null))
      .catch(() => setBadge(null));
  }, [handle]);
  if (!badge) return null;
  return (
    <span style={{ position: "absolute", right: -4, bottom: -4, borderRadius: "50%", boxShadow: "0 0 0 2.5px var(--paper)" }}>
      <SeasonBadge badge={badge} size={size} />
    </span>
  );
}

/* ── FeedBadge — the ONE badge next to an author name (v3 §2.4/§3/§4) ───────
   v8 25-Aug polish: author chips are NEUTRAL ink chips — one style (bone bg,
   --ink-mute text, 1px border) regardless of tier, so feed cards stop reading
   as "rainbow badges". The rewards surfaces (BadgeSheet, /rewards, leaderboard)
   keep their full tier colors. */
export function FeedBadge({ badge, size = "sm" }: { badge: FeedBadgeT | null | undefined; size?: "sm" | "md" }) {
  const [open, setOpen] = useState(false);
  if (!badge) return null;
  const sm = size === "sm";
  const isFirst = badge.kind === "first_start";
  const Icon = isFirst ? null : (TIER_VIS[badge.code]?.Icon ?? Box);
  // v8 shared.jsx:1009-1027 — the sm feed pill is TEXT-ONLY for rank badges
  // (emoji still renders for First Start); the md pill keeps the tier icon.
  const showIcon = isFirst || !sm;
  return (
    <>
      <button
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(true); }}
        title={badge.name}
        style={{
          display: "inline-flex", alignItems: "center", gap: sm ? 3 : 4, flexShrink: 0, cursor: "pointer",
          padding: sm ? "2px 7px" : "3px 9px 3px 6px", borderRadius: 999,
          background: "var(--bone)", border: "1px solid var(--border-strong)", lineHeight: sm ? 1 : 1.4,
          whiteSpace: "nowrap",
        }}
      >
        {showIcon && (
          <span style={{ display: "inline-flex", fontSize: sm ? 9 : 13 }}>
            {isFirst ? (badge.emoji ?? "⭐") : Icon && <Icon size={13} strokeWidth={2.3} color="var(--ink-mute)" />}
          </span>
        )}
        <span style={{ fontSize: sm ? 10 : 12.5, fontWeight: 700, color: "var(--ink-soft)", letterSpacing: "0.02em" }}>{badge.name}</span>
      </button>
      {open && <BadgeSheet badge={badge} onClose={() => setOpen(false)} />}
    </>
  );
}

/* ── BadgeSheet — bottom-sheet explaining a tapped badge (v3 §4) ─────────── */
/* v8 data.jsx:1254-1259 — verbatim. */
const FIRST_START_DESC: Record<string, string> = {
  founding: "One of the founding members of Scorred. A permanent badge, manually awarded — never expires.",
  early_believer: "One of the first believers in Scorred — here before the crowd. A permanent badge that never expires.",
  pioneer: "An early user who helped shape Scorred from the start. A permanent badge that never expires.",
};
/* Season badges reuse the same sheet (v8 shared.jsx:1030-1076 explains all three
   badge types); wrap a SeasonBadgeT so the discriminated union stays typed. */
export type SheetBadge = FeedBadgeT | { kind: "season"; season: SeasonBadgeT };
const SEASON_SHEET_NAME: Record<string, string> = {
  gold: "Gold Badge", silver: "Silver Badge", bronze: "Bronze Badge", finalist: "Finalist Badge",
};
export function BadgeSheet({ badge, onClose, onShare }: { badge: SheetBadge; onClose: () => void; onShare?: () => void }) {
  const isFirst = badge.kind === "first_start";
  const isSeason = badge.kind === "season";
  const typeLabel = isSeason ? "Season badge" : isFirst ? "Permanent badge" : "Rank badge";
  const name = isSeason ? (SEASON_SHEET_NAME[badge.season.tier] ?? "Season Badge") : badge.name;
  const desc = isSeason
    ? (() => {
        // v8 data.jsx:1297 — season badge description string.
        const m = BADGE_TIER[badge.season.tier] ?? BADGE_TIER.finalist;
        const k = BADGE_KIND[badge.season.kind] ?? BADGE_KIND.weekly;
        return `${k.label} · ${badge.season.period} · ${m.label}. Earns +${badge.season.bonus_xp} bonus XP toward your lifetime rank.`;
      })()
    : isFirst
    ? (FIRST_START_DESC[badge.code] ?? "A permanent First Start badge, manually assigned by the Scorred team.")
    : (() => {
        const t = REWARD_TIERS.find((r) => r.id === badge.code);
        return t ? `Your current rank, earned from ${t.at.toLocaleString("en-IN")}+ lifetime Collector XP. It updates automatically as you level up.` : "Your current collector rank, from lifetime XP.";
      })();
  // Portal to <body>: the feed PostCard applies a CSS transform on hover, which
  // would otherwise trap this position:fixed sheet inside the card (it'd render
  // small, just under the author name, and jump around on resize).
  // v8 shared.jsx:1030-1076 bottom sheet: 0.40 scrim, bottom-anchored r20 top
  // corners, house 36×4 drag handle, no X — handle/backdrop dismiss like our
  // other sheets. maxWidth 460 caps it centered on lg+ (full-bleed on phones).
  if (typeof document === "undefined") return null;
  return createPortal(
    <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 60, display: "flex", alignItems: "flex-end", justifyContent: "center", background: "rgba(0,0,0,0.40)" }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: "100%", maxWidth: 460, background: "var(--paper)", borderRadius: "20px 20px 0 0", padding: "8px 0 40px", boxShadow: "0 -4px 28px rgba(0,0,0,0.14)" }}>
        <div onClick={onClose} style={{ width: 36, height: 4, borderRadius: 2, background: "var(--border-strong)", margin: "8px auto 22px", cursor: "pointer" }} />
        <div style={{ textAlign: "center", padding: "0 28px 22px" }}>
          <div style={{ display: "flex", justifyContent: "center", marginBottom: 16 }}>
            {isSeason ? <SeasonBadge badge={badge.season} size={76} /> : isFirst ? <FirstStartTile code={badge.code} size={76} /> : <TierBadge tierId={badge.code} size={76} />}
          </div>
          <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--ink-faint)", marginBottom: 6 }}>{typeLabel}</div>
          <div style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 22, letterSpacing: "-0.02em", color: "var(--ink)", marginBottom: 12 }}>{name}</div>
          <div style={{ fontSize: 14, color: "var(--ink-mute)", lineHeight: 1.65, maxWidth: 280, margin: "0 auto" }}>{desc}</div>
        </div>
        <div style={{ padding: "0 20px" }}>
          {/* v9 shared.jsx:1081 — your own badge: "Share achievement" above Close. */}
          {onShare && (
            <button onClick={() => { onClose(); onShare(); }}
              style={{ width: "100%", padding: 14, marginBottom: 8, borderRadius: 14, border: "none", background: "var(--stamp-red)", color: "#fff", fontFamily: "var(--font-body)", fontWeight: 700, fontSize: 15, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
              <Share2 size={17} />Share achievement
            </button>
          )}
          <button
            onClick={onClose}
            style={{ width: "100%", padding: 14, borderRadius: 14, border: "none", background: "var(--bone)", color: "var(--ink)", fontFamily: "var(--font-body)", fontWeight: 600, fontSize: 15, cursor: "pointer" }}
          >
            Got it
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

/* ── EarnRow — a single "way to earn" ───────────────────────────────────── */
export function EarnRow({ action, onClick }: { action: EarnAction; onClick?: () => void }) {
  const Icon = EARN_ICON[action.icon] ?? Zap;
  // v8 Rewards.jsx:187 — a row-specific `note` wins (db_new: "First to add earns
  // +50 XP"); otherwise our v5 cap copy, then the plain Repeatable fallback.
  const sub = action.freq === "once"
    ? (action.progress ? `${action.progress.done}/${action.progress.total} steps done` : "One-time")
    : action.freq === "daily" ? "Once a day"
    : action.note ?? (action.cap ? `Up to ${action.cap}/day` : "Repeatable");
  // Earn-action deep links: a row with a target is tappable and routes to the
  // surface where the action is performed (compose, events, …).
  const Tag = onClick ? "button" : "div";
  return (
    <Tag onClick={onClick} style={{ display: "flex", alignItems: "center", gap: 12, padding: "11px 13px", borderRadius: 13, border: "1px solid var(--border)", background: "var(--paper-soft)", width: "100%", textAlign: "left", cursor: onClick ? "pointer" : "default" }}>
      <div style={{ width: 38, height: 38, borderRadius: 10, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", background: "var(--bone)", color: "var(--ink-mute)" }}>
        <Icon size={18} />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: "var(--ink)" }}>{action.label}</div>
        <div style={{ fontSize: 11.5, color: "var(--ink-faint)", marginTop: 1 }}>{sub}</div>
      </div>
      <span style={{ fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: 13.5, color: "var(--verified-teal)" }}>+{action.xp}</span>
      {onClick && <ChevronRight size={16} style={{ color: "var(--ink-ghost)", flexShrink: 0, marginLeft: 2 }} />}
    </Tag>
  );
}

/* ── FilterChip — leaderboard sub-filter ────────────────────────────────── */
export function FilterChip({ active, color, icon, onClick, children }: { active?: boolean; color?: string; icon?: React.ReactNode; onClick?: () => void; children: React.ReactNode }) {
  const c = color || "var(--ink)";
  return (
    <button onClick={onClick} style={{
      display: "inline-flex", alignItems: "center", gap: 5, flexShrink: 0, whiteSpace: "nowrap", cursor: "pointer",
      padding: icon ? "7px 12px 7px 10px" : "7px 14px", borderRadius: 999, fontSize: 12.5, fontWeight: 600,
      border: `1px solid ${active ? c : "var(--border)"}`,
      background: active ? c : "var(--paper)",
      color: active ? "var(--paper)" : "var(--ink-mute)",
    }}>
      {icon && <span style={{ display: "flex" }}>{icon}</span>}
      {children}
    </button>
  );
}

/* ── RewardCard — compact rank card on the profile header (own + others) ──
 * Self-fetches /users/{handle}/rank so profile integration stays a one-liner.
 *
 * design_v7 (DV7-01) tightened this: tier-tinted surface, XP inline in the title row,
 * a slimmer 6px bar, and the CTAs inside the card — it now costs one row of vertical
 * space instead of three, which is what let the v7 profile header lose its separate
 * stat bar. The First Start pill moved out: it's a slot in the BadgeShelf next to the
 * name. The Refer/Settings squares that used to sit alongside are GONE — design_v7's
 * 2026-08-09 batch replaced them with `{isMe && null}` in Rewards.jsx and moved both into
 * the profile's ≡ account drawer. */
export function RewardCard({ handle, isMe }: { handle: string; isMe: boolean }) {
  const router = useRouter();
  const [d, setD] = useState<RankCardData | null>(null);
  useEffect(() => {
    api.get<RankCardData>(`/users/${handle}/rank`).then(setD).catch(() => setD(null));
  }, [handle]);
  if (!d) return null;

  const { tier, pct } = d.rank;
  const tcolor = (TIER_VIS[tier.id] ?? TIER_VIS.rookie).color;

  // v8 Rewards.jsx :150 ("Rank Row" Option 1) — on someone ELSE's profile the full card
  // collapses to a single-line pill (badge + tier + inline progress + XP) that opens the
  // Leaderboard. Your own profile keeps the full card with the Earn-points CTA below.
  if (!isMe) {
    return (
      <button
        onClick={() => router.push("/leaderboard")}
        style={{
          marginTop: 14, display: "flex", alignItems: "center", gap: 9, width: "100%", padding: "9px 12px",
          borderRadius: 12, border: `1px solid color-mix(in oklab, ${tcolor} 45%, var(--border))`,
          background: `color-mix(in oklab, ${tcolor} 10%, var(--paper-soft))`, cursor: "pointer", fontFamily: "var(--font-body)",
        }}
      >
        <TierBadge tierId={tier.id} size={26} />
        <span style={{ fontWeight: 700, fontSize: 13, color: "var(--ink)", flexShrink: 0 }}>{tier.name}</span>
        <span style={{ flex: 1, height: 5, borderRadius: 999, background: "rgba(0,0,0,0.08)", overflow: "hidden" }}>
          <span style={{ display: "block", height: "100%", width: pct + "%", background: tcolor, borderRadius: 999 }} />
        </span>
        <span style={{ fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: 12.5, color: "var(--ink)", flexShrink: 0 }}>{fmt(d.xp)} XP</span>
      </button>
    );
  }

  // v9 [2] (founder 2026-12-17): your own card is ONE slim row (rank, bar, XP, ›). Tapping it
  // opens Rewards — daily check-in, ways to earn, the rank ladder and the leaderboard live
  // there. The "+N this week" / "N XP to next" lines and the Earn points / Leaderboard
  // buttons left the profile (Earn points is still in the ☰ drawer).
  return (
    <button
      onClick={() => router.push("/rewards")}
      aria-label={`${tier.name}, ${fmt(d.xp)} XP. Open rewards and ways to earn XP`}
      style={{
        marginTop: 12, display: "flex", alignItems: "center", gap: 10, width: "100%", padding: "9px 12px",
        borderRadius: 14, border: `1px solid color-mix(in oklab, ${tcolor} 45%, var(--border))`,
        background: `color-mix(in oklab, ${tcolor} 10%, var(--paper-soft))`, cursor: "pointer", fontFamily: "var(--font-body)", textAlign: "left",
      }}
    >
      <TierBadge tierId={tier.id} size={28} />
      <span style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 14, color: "var(--ink)", flexShrink: 0 }}>{tier.name}</span>
      <span style={{ flex: 1, minWidth: 24, height: 6, borderRadius: 999, background: "rgba(0,0,0,0.08)", overflow: "hidden" }}>
        <span style={{ display: "block", height: "100%", width: pct + "%", background: tcolor, borderRadius: 999, transition: "width 320ms var(--ease-out)" }} />
      </span>
      <span style={{ fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: 13, color: "var(--ink)", flexShrink: 0, fontFeatureSettings: '"tnum" 1' }}>{fmt(d.xp)} XP</span>
      <ChevronRight size={15} style={{ color: "var(--ink-mute)", flexShrink: 0 }} />
    </button>
  );
}

/** The Share badge screen's ?b= for a sheet badge. */
export function shareKey(b: SheetBadge): string {
  return b.kind === "season" ? `season:${b.season.id}` : b.kind === "first_start" ? "first_start" : "rank";
}

/* ── BadgeShelf — First Start + season badges on the profile header (v3 §2.1) ──
   v8 Rewards.jsx:67-121 — a bare inline-flex strip (no wrapper pill): each badge
   is INDIVIDUALLY tappable → BadgeSheet, a "+N" mono circle collects the
   overflow past 4 slots, and a separate bordered-transparent count pill
   ("{n} badge{s}" + chevron) opens the trophy case. */
export function BadgeShelf({ handle, style }: { handle: string; style?: React.CSSProperties }) {
  const router = useRouter();
  const [d, setD] = useState<TrophyCaseData | null>(null);
  const [sheet, setSheet] = useState<SheetBadge | null>(null);
  useEffect(() => {
    api.get<TrophyCaseData>(`/users/${handle}/badges`).then(setD).catch(() => setD(null));
  }, [handle]);
  if (!d) return null;
  const fs = d.first_start;
  const total = d.count + (fs ? 1 : 0);
  if (total === 0) return null;
  // v6 (DV6-02) — First Start badge takes the priority slot, then season badges
  // collapsed by tier with a count.
  const groups = groupBadgeSlots(fs, d.badges);
  const slots = groups.slice(0, 4);
  const overflow = groups.length - slots.length;
  const openCase = () => router.push(`/profile/${handle}/badges`);
  return (
    <>
      {sheet && <BadgeSheet badge={sheet} onClose={() => setSheet(null)} onShare={d.is_me ? () => router.push(`/share/badge?b=${shareKey(sheet)}`) : undefined} />}
      <span style={{ display: "inline-flex", alignItems: "center", gap: 4, flexShrink: 0, ...style }}>
        {slots.map((slot, i) => (
          <span key={slot.key} style={{ marginLeft: i ? -6 : 0, borderRadius: "50%", boxShadow: "0 0 0 2px var(--paper)", position: "relative" }}>
            <button
              aria-label={slot.kind === "first" ? (fs?.name ?? "First Start badge") : `${slot.badge.title} badge`}
              onClick={() => setSheet(slot.kind === "season"
                ? { kind: "season", season: slot.badge }
                : fs ? { kind: "first_start", code: fs.id, name: fs.name, emoji: fs.emoji } : null)}
              style={{ display: "flex", background: "none", border: "none", padding: 0, cursor: "pointer" }}>
              {slot.kind === "first"
                ? <FirstStartTile code={slot.code} size={26} />
                : <SeasonBadge badge={slot.badge} size={26} />}
            </button>
            {slot.count > 1 && (
              <span style={{ position: "absolute", top: -4, right: -4, minWidth: 14, height: 14, borderRadius: 999, background: "var(--stamp-red)", color: "#fff", fontSize: 8, fontWeight: 800, display: "flex", alignItems: "center", justifyContent: "center", padding: "0 3px", border: "1.5px solid var(--paper)", lineHeight: 1, pointerEvents: "none" }}>{slot.count}</span>
            )}
          </span>
        ))}
        {overflow > 0 && (
          <button onClick={openCase} style={{
            marginLeft: -4, width: 26, height: 26, borderRadius: "50%",
            background: "var(--bone)", border: "2px solid var(--paper)",
            display: "flex", alignItems: "center", justifyContent: "center",
            fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: 9, color: "var(--ink-mute)",
            cursor: "pointer", flexShrink: 0,
          }}>+{overflow}</button>
        )}
        <button onClick={openCase} style={{
          marginLeft: 4, padding: "3px 8px", borderRadius: 999, border: "1px solid var(--border)",
          background: "transparent", fontFamily: "var(--font-body)", fontWeight: 600, fontSize: 11,
          color: "var(--ink-faint)", cursor: "pointer", display: "flex", alignItems: "center", gap: 3,
          whiteSpace: "nowrap", flexShrink: 0,
        }}>
          {total} badge{total !== 1 ? "s" : ""}
          <ChevronRight size={12} style={{ color: "var(--ink-ghost)" }} />
        </button>
      </span>
    </>
  );
}

/* Group badges into shelf slots: First Start (priority, one slot per badge) then
   season badges collapsed by tier with a count (v6 DV6-02). */
export type BadgeSlot =
  | { key: string; kind: "first"; code: string; count: number }
  | { key: string; kind: "season"; badge: SeasonBadgeT; count: number };
export function groupBadgeSlots(fs: FirstStart | null, badges: SeasonBadgeT[]): BadgeSlot[] {
  const slots: BadgeSlot[] = [];
  if (fs) slots.push({ key: "first-" + fs.id, kind: "first", code: fs.id, count: 1 });
  const byTier = new Map<string, { badge: SeasonBadgeT; count: number }>();
  for (const b of badges) {
    const tier = b.tier || "finalist";
    const g = byTier.get(tier);
    if (g) g.count++;
    else byTier.set(tier, { badge: b, count: 1 });
  }
  for (const [tier, g] of byTier) slots.push({ key: "season-" + tier, kind: "season", badge: g.badge, count: g.count });
  return slots;
}

/* ── resetInfo — leaderboard reset clock (v3 §9) ────────────────────────── */
export function resetInfo(period: string): { label: string; soon: boolean } {
  if (period === "all") {
    return { label: "Lifetime total — never resets", soon: false };
  }
  const now = new Date();
  const d = (8 - now.getDay()) % 7 || 7; // days until next Monday
  return { label: `Resets Monday · in ${d} day${d > 1 ? "s" : ""}`, soon: d <= 1 };
}

/* Re-exports so pages can pull these icons from one place */
export { Clock, TrendingUp, Trophy, Zap } from "lucide-react";
