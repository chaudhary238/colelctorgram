"use client";

/**
 * v9 share cards — the card ART (design_v9 ShareCard.jsx / RankShare.jsx / BadgeShare.jsx /
 * ShelfView.jsx ShelfCardArt), in OUR brand (founder 2026-12-17): #FF2442 instead of v9's
 * #C72A2A, Geist instead of Barlow Condensed, Lucide icons instead of emoji medals, our
 * wordmark instead of the "SCORRED" text mark. Every card ends with `cardLink(handle)`.
 *
 * Each card is a pure function of a JSON snapshot (`ShareCard*`), so the very same object
 * is what "Post to Scorred feed" stores on the post (posts.share_card) and what the feed /
 * post page draws back. Sizes are container-relative (cqw) so one card renders crisply at
 * any width — the preview, the feed tile and the 1080px PNG export.
 */

import { forwardRef, useEffect, useRef, useState } from "react";
import { Medal, Star, Sprout, Flame, TrendingUp, Trophy, Zap, Award } from "lucide-react";
import { TIER_VIS, BADGE_TIER } from "@/components/gamification";
import { ShelfUnit } from "@/components/ShelfView";
import { cdnOriginal } from "@/lib/cdn";
import { cardLink, corsSrc } from "@/lib/shareCard";

/* ── snapshots (what a share-card post stores) ─────────────────────────── */
export type CardStyleId = "light" | "dark" | "red";
export type CardFmtId = "story" | "post" | "square";
export interface CardPhoto { src: string | null; tone: string }

export interface ItemCardData {
  kind: "item"; style: CardStyleId; fmt: CardFmtId; photo: CardPhoto;
  headline: string; title: string; meta: string; handle: string; item_id?: string;
}
export interface CollectionCardData {
  kind: "collection"; tiles: CardPhoto[]; headline: string; count: number;
  split: { label: string; n: number }[]; handle: string;
}
export interface ShelfCardData {
  kind: "shelf"; items: { id: string; title: string; image: string | null; tone: string }[];
  title: string; handle: string;
}
export type RankVariant = "rankup" | "podium" | "climb" | "rank" | "board" | "challenge";
export interface RankRow { name: string; handle: string; tier_id: string; tier_name: string; points: number; is_me: boolean; rank: number }
export interface RankCardData {
  kind: "rank"; variant: RankVariant; period: "week" | "all"; handle: string; name: string;
  tier_id: string; tier_name: string; prev_tier_name: string | null;
  rank: number; points: number; top_pct: number | null;
  above: { name: string; points: number } | null; below?: { name: string; points: number; tier_id: string; tier_name: string } | null;
  rows: RankRow[];
}
export type CardBadge =
  | { type: "season"; tier: string; kind: string; period: string; bonus_xp: number }
  | { type: "first_start"; code: string; name: string }
  | { type: "rank"; code: string; name: string };
export type BadgeVariant = "unlocked" | "tally" | "case";
export interface BadgeCardData {
  kind: "badge"; variant: BadgeVariant; fresh: boolean; badge: CardBadge;
  count: number; groups: { badge: CardBadge; count: number }[]; season_wins: number;
  handle: string; name: string; tier_id: string; tier_name: string;
}
export type ShareCardData = ItemCardData | CollectionCardData | ShelfCardData | RankCardData | BadgeCardData;

/* ── brand tokens for the art (hex: the PNG export has no app CSS vars to lean on) ── */
const RED = "#FF2442";
const DARK = "#14110F";
const WORDMARK = "/brand/wordmark-crop.png";
export const CARD_STYLES: { id: CardStyleId; label: string; bg: string; ink: string; sub: string; accent: string }[] = [
  { id: "light", label: "Shelf", bg: "#FFFFFF", ink: DARK, sub: "#6B625B", accent: RED },
  { id: "dark", label: "Spotlight", bg: DARK, ink: "#FFFFFF", sub: "rgba(255,255,255,0.7)", accent: "#FF5A6E" },
  { id: "red", label: "Stamp", bg: RED, ink: "#FFFFFF", sub: "rgba(255,255,255,0.86)", accent: "#FFFFFF" },
];
export const CARD_FORMATS: { id: CardFmtId; label: string; ratio: string }[] = [
  { id: "story", label: "Story", ratio: "9/16" },
  { id: "post", label: "Post", ratio: "4/5" },
  { id: "square", label: "Square", ratio: "1/1" },
];
const TONES: Record<string, string> = {
  red: "linear-gradient(135deg, #B73B2E 0%, #842A24 100%)",
  gold: "linear-gradient(135deg, #E8A33D 0%, #B07724 100%)",
  teal: "linear-gradient(135deg, #3FA39B 0%, #1F6E68 100%)",
  plum: "linear-gradient(135deg, #8B4870 0%, #4E2640 100%)",
  forest: "linear-gradient(135deg, #4A8E5F 0%, #234A30 100%)",
  ink: "linear-gradient(135deg, #3A332E 0%, #14110F 100%)",
  bone: "linear-gradient(135deg, #E8E1D6 0%, #CFC6B8 100%)",
};
const TIER_HEX: Record<string, string> = {
  rookie: "#666666", hunter: "#2D5F3F", collector: "#2D8F87", curator: "#6B3656",
  archivist: "#C48420", legend: RED, icon: "#1A1A1A",
};
const FIRST_START_HEX: Record<string, string> = { founding: "#1A1A1A", early_believer: "#2D5F3F", pioneer: "#6B3656" };
const FIRST_START_ICON = { founding: Star, early_believer: Sprout, pioneer: Flame } as const;
const TIER_WORD: Record<string, string> = { gold: "Gold", silver: "Silver", bronze: "Bronze", finalist: "Finalist" };
const BADGE_PLACE: Record<string, string> = { gold: "1st place", silver: "2nd place", bronze: "3rd place", finalist: "Top 10" };
const HEX_BADGE: Record<string, { fill: string; ink: string; ring: string }> = {
  gold: { fill: "#F0C04A", ink: "#5A3D00", ring: "#CE991C" },
  silver: { fill: "#C6CCD4", ink: "#3D434C", ring: "#9BA3AD" },
  bronze: { fill: "#D49A66", ink: "#4A2C12", ring: "#B27B43" },
  finalist: { fill: "#F2ECE2", ink: "#2D8F87", ring: "#2D8F87" },
};
void BADGE_TIER;

const fmtXP = (n: number) => n.toLocaleString("en-IN");
const article = (w: string) => (/^[AEIOU]/i.test(w) ? "an" : "a");
const firstName = (n: string) => (n || "").split(" ")[0];

/** Card px → container-relative units, for a card designed `base` px wide. */
const cq = (base: number) => (n: number) => `${((n / base) * 100).toFixed(3)}cqw`;

/** A plain <img> (no srcset/lazy) so the PNG export can inline it; tone gradient fallback. */
function Photo({ p, style }: { p: CardPhoto; style?: React.CSSProperties }) {
  return (
    <div style={{ width: "100%", height: "100%", background: TONES[p.tone] ?? TONES.ink, position: "relative", overflow: "hidden", ...style }}>
      {p.src && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={corsSrc(cdnOriginal(p.src))} alt="" crossOrigin="anonymous" draggable={false}
          onError={(e) => { e.currentTarget.style.display = "none"; }}
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />
      )}
    </div>
  );
}

function Wordmark({ height, white }: { height: string | number; white: boolean }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={WORDMARK} alt="Scorred" style={{ height, width: "auto", display: "block", flexShrink: 0, filter: white ? "brightness(0) invert(1)" : "none" }} />;
}

/* ══ Item card (v9 ItemShareCard) ══════════════════════════════════════ */
function Stamp({ text, s, u }: { text: string; s: (typeof CARD_STYLES)[number]; u: (n: number) => string }) {
  const c = s.id === "red" ? "#fff" : s.accent;
  return (
    <span style={{
      display: "inline-block", alignSelf: "flex-start", padding: `${u(4)} ${u(9)}`, borderRadius: u(6), transform: "rotate(-3deg)",
      border: `${u(1.8)} solid ${c}`, color: c, fontFamily: "var(--font-display)", fontWeight: 900,
      fontSize: u(text.length > 18 ? 9 : text.length > 14 ? 11 : 13), letterSpacing: text.length > 18 ? "0.03em" : "0.06em",
      textTransform: "uppercase", lineHeight: 1, whiteSpace: "nowrap", maxWidth: "100%", boxSizing: "border-box", overflow: "hidden", textOverflow: "ellipsis",
    }}>{text}</span>
  );
}

function ItemFooter({ s, handle, u }: { s: (typeof CARD_STYLES)[number]; handle: string; u: (n: number) => string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: u(8) }}>
      <Wordmark height={u(14)} white={s.id !== "light"} />
      <span style={{ fontFamily: "var(--font-mono)", fontSize: u(8.5), color: s.sub, whiteSpace: "nowrap", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>{cardLink(handle)}</span>
    </div>
  );
}

export function ItemCard({ d }: { d: ItemCardData }) {
  const s = CARD_STYLES.find((x) => x.id === d.style) ?? CARD_STYLES[0];
  const fmt = CARD_FORMATS.find((x) => x.id === d.fmt) ?? CARD_FORMATS[0];
  const u = cq(240);
  const tall = fmt.id === "story";
  const shell: React.CSSProperties = { containerType: "inline-size", width: "100%", aspectRatio: fmt.ratio, borderRadius: 14, overflow: "hidden", background: s.bg };
  const titleEl = (size: number) => (
    <div style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: u(size), lineHeight: 1.12, color: s.ink, textWrap: "balance", letterSpacing: "-0.01em" }}>{d.title}</div>
  );
  if (s.id === "dark") {
    return (
      <div style={shell}>
        <div style={{ position: "relative", width: "100%", height: "100%" }}>
          <Photo p={d.photo} style={{ position: "absolute", inset: 0 }} />
          <div style={{ position: "absolute", inset: 0, background: "linear-gradient(180deg, rgba(20,17,15,0) 38%, rgba(20,17,15,0.92) 82%)" }} />
          <div style={{ position: "absolute", left: u(14), right: u(14), bottom: u(12), display: "flex", flexDirection: "column", gap: u(7) }}>
            <Stamp text={d.headline} s={s} u={u} />
            {titleEl(tall ? 19 : 16)}
            {d.meta && <div style={{ fontSize: u(10.5), color: s.sub }}>{d.meta}</div>}
            <div style={{ height: 1, background: "rgba(255,255,255,0.18)", margin: `${u(3)} 0 ${u(1)}` }} />
            <ItemFooter s={s} handle={d.handle} u={u} />
          </div>
        </div>
      </div>
    );
  }
  const frame = s.id === "red";
  return (
    <div style={{ ...shell, boxShadow: s.id === "light" ? "inset 0 0 0 1px #E6E1DA" : "none" }}>
      <div style={{ height: "100%", display: "flex", flexDirection: "column", padding: frame ? u(12) : 0, boxSizing: "border-box" }}>
        <div style={{ flex: 1, minHeight: 0, borderRadius: frame ? u(9) : 0, overflow: "hidden", boxShadow: frame ? `0 0 0 ${u(4)} #fff` : "none" }}>
          <Photo p={d.photo} />
        </div>
        <div style={{ padding: frame ? `${u(12)} ${u(2)} 0` : `${u(12)} ${u(14)} ${u(12)}`, display: "flex", flexDirection: "column", gap: u(6) }}>
          <Stamp text={d.headline} s={s} u={u} />
          {titleEl(tall ? 18 : 15)}
          <div style={{ fontSize: u(10.5), color: s.sub, marginBottom: u(4), minHeight: u(4) }}>{d.meta}</div>
          <ItemFooter s={s} handle={d.handle} u={u} />
        </div>
      </div>
    </div>
  );
}

/* ══ Collection card (v9 CollectionShareCard — the sheet always uses red · 4:5) ══ */
export function CollectionCard({ d }: { d: CollectionCardData }) {
  const u = cq(432);
  const ink = "#FFFFFF", sub = "rgba(255,255,255,0.88)";
  const bars = ["#FFFFFF", "rgba(255,255,255,0.62)", "rgba(255,255,255,0.36)", "rgba(255,255,255,0.2)"];
  const t5 = Array.from({ length: 5 }, (_, i) => d.tiles[i] ?? { src: null, tone: "bone" });
  const more = Math.max(0, (d.count || 0) - 4);
  const total = d.split.reduce((a, p) => a + p.n, 0) || 1;
  return (
    <div style={{ containerType: "inline-size", aspectRatio: "4/5", width: "100%", background: RED, borderRadius: 14, overflow: "hidden" }}>
      <div style={{ height: "100%", boxSizing: "border-box", padding: u(24), display: "flex", flexDirection: "column", gap: u(12), color: ink, fontFamily: "var(--font-body)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: u(8) }}>
          <span style={{ fontFamily: "var(--font-mono)", fontSize: u(11), fontWeight: 700, background: "#FFFFFF", color: "#C41A33", padding: `${u(4)} ${u(9)}`, borderRadius: 999, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}>{d.headline}</span>
          <span style={{ fontSize: u(13), fontWeight: 600, color: sub, flexShrink: 0 }}>@{d.handle}</span>
        </div>
        <div style={{ display: "flex", alignItems: "baseline", gap: u(8) }}>
          <span style={{ fontFamily: "var(--font-display)", fontSize: u(64), lineHeight: 1, fontWeight: 800, letterSpacing: "-0.03em" }}>{d.count}</span>
          <span style={{ fontSize: u(18), fontWeight: 600, color: sub }}>{d.count === 1 ? "item" : "items"}</span>
        </div>
        {d.split.length === 1 && <div style={{ fontSize: u(14), color: sub }}>All <b style={{ color: ink }}>{d.split[0].label}</b></div>}
        {d.split.length > 1 && (
          <div style={{ display: "flex", flexDirection: "column", gap: u(6) }}>
            <div style={{ display: "flex", height: u(8), borderRadius: u(4), overflow: "hidden", gap: u(2) }}>
              {d.split.map((p, i) => <div key={p.label} style={{ width: `${(p.n / total) * 100}%`, background: bars[i] }} />)}
            </div>
            <div style={{ display: "flex", gap: u(14), fontSize: u(12), color: sub, whiteSpace: "nowrap", overflow: "hidden" }}>
              {d.split.map((p) => <span key={p.label}><b style={{ color: ink }}>{p.n}</b> {p.label}</span>)}
            </div>
          </div>
        )}
        <div style={{ flex: 1, minHeight: 0, display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gridTemplateRows: "repeat(2, minmax(0, 1fr))", gap: u(5) }}>
          {t5.map((t, i) => (
            <div key={i} style={{ position: "relative", minHeight: 0, borderRadius: i === 0 ? u(10) : u(8), overflow: "hidden", ...(i === 0 ? { gridColumn: "span 2", gridRow: "span 2" } : {}) }}>
              <Photo p={t} />
              {i === 4 && more > 1 && (
                <div style={{ position: "absolute", inset: 0, background: "rgba(120,10,25,0.72)", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 800, fontSize: u(20) }}>+{more}</div>
              )}
            </div>
          ))}
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: u(8), paddingTop: u(12), borderTop: "1px solid rgba(255,255,255,0.3)" }}>
          <Wordmark height={u(20)} white />
          <span style={{ fontFamily: "var(--font-mono)", fontSize: u(12), color: sub, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}>{cardLink(d.handle)}</span>
        </div>
      </div>
    </div>
  );
}

/* ══ Shelf card (v9 ShelfCardArt — drawn at a fixed 370px, scaled for previews) ══ */
export const SHELF_CARD_W = 370;
export const ShelfCard = forwardRef<HTMLDivElement, { d: ShelfCardData }>(function ShelfCard({ d }, ref) {
  return (
    <div ref={ref} data-card-width={SHELF_CARD_W} style={{
      width: SHELF_CARD_W, flex: "none", overflow: "hidden", padding: "22px 0 18px", boxSizing: "border-box",
      background: "radial-gradient(ellipse 90% 60% at 50% 0%, #4A3020, #1A110B 70%)", fontFamily: "var(--font-body)",
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "0 22px 4px" }}>
        <span style={{ width: 38, height: 38, borderRadius: 19, flex: "none", background: "linear-gradient(135deg,#C08D5D,#6E4A2A)", boxShadow: "0 0 0 2px #F1D79C" }} />
        <div style={{ minWidth: 0, flex: 1 }}>
          <b style={{ display: "block", fontSize: 16, color: "#FFF4E4" }}>@{d.handle}</b>
          <span style={{ display: "block", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", fontFamily: "var(--font-mono)", fontSize: 11, fontWeight: 600, letterSpacing: ".06em", textTransform: "uppercase", color: "#D9BC93" }}>My shelf</span>
        </div>
      </div>
      <div style={{ margin: "12px 22px 14px", fontFamily: "var(--font-display)", fontWeight: 700, fontSize: d.title.length > 20 ? 23 : 30, lineHeight: 1.05, letterSpacing: "-.02em", color: "#FFF4E4", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", height: 32, display: "flex", alignItems: "flex-end" }}>{d.title}</div>
      <div style={{ margin: "0 12px 14px" }}>
        <ShelfUnit plain items={d.items.map((i) => ({ ...i, pinned: false }))} />
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "0 22px" }}>
        <Wordmark height={22} white />
        <span style={{ fontFamily: "var(--font-mono)", fontSize: 12.5, color: "rgba(255,244,228,0.75)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}>{cardLink(d.handle)}</span>
      </div>
    </div>
  );
});

/** Fits a fixed-width card into whatever width its parent gives it (v9 ScaleTo). */
export function ScaleTo({ w, width, children }: { w: number; width: number; children: React.ReactNode }) {
  return (
    <div style={{ width, overflow: "hidden" }}>
      <div style={{ width: w, zoom: width / w }}>{children}</div>
    </div>
  );
}

/* ══ Rank + badge shared bits (v9 RsTier / RsAv) ═══════════════════════ */
const r3 = cq(300); // v9 rsU: px / 3 cqw on a 300px-wide card

function TierTile({ tierId, px }: { tierId: string; px: number }) {
  const c = TIER_HEX[tierId] ?? TIER_HEX.rookie;
  const Icon = (TIER_VIS[tierId] ?? TIER_VIS.rookie).Icon;
  return (
    <div style={{
      width: r3(px), height: r3(px), borderRadius: r3(px * 0.3), flexShrink: 0, position: "relative", overflow: "hidden",
      display: "flex", alignItems: "center", justifyContent: "center", background: c, color: "#fff",
      boxShadow: `0 ${r3(px * 0.05)} ${r3(px * 0.14)} ${c}55, inset 0 1px 0 rgba(255,255,255,0.35)`,
    }}>
      <span style={{ position: "absolute", top: "-30%", left: "-10%", width: "70%", height: "70%", borderRadius: "50%", background: "rgba(255,255,255,0.28)", filter: "blur(2px)" }} />
      <Icon strokeWidth={2} style={{ position: "relative", width: "50%", height: "50%" }} />
    </div>
  );
}

function Initial({ name, tierId, px }: { name: string; tierId: string; px: number }) {
  return (
    <div style={{
      width: r3(px), height: r3(px), borderRadius: "50%", flexShrink: 0, background: TIER_HEX[tierId] ?? "#666666",
      boxShadow: "0 0 0 1.5px rgba(255,255,255,0.7)", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center",
      fontFamily: "var(--font-display)", fontWeight: 700, fontSize: r3(px * 0.42), lineHeight: 1,
    }}>{((name || "?").trim()[0] || "?").toUpperCase()}</div>
  );
}

/** The red achievement canvas both rank and badge cards sit on. */
function RedCanvas({ fmt = "story", pad, children }: { fmt?: "story" | "post"; pad: string; children: React.ReactNode }) {
  return (
    <div style={{ containerType: "inline-size", width: "100%", aspectRatio: fmt === "post" ? "4/5" : "9/16", background: RED, borderRadius: 16, overflow: "hidden" }}>
      <div style={{ height: "100%", display: "flex", flexDirection: "column", boxSizing: "border-box", padding: pad, fontFamily: "var(--font-body)", color: "#fff" }}>{children}</div>
    </div>
  );
}

const big: React.CSSProperties = { fontFamily: "var(--font-display)", fontWeight: 900, letterSpacing: "-0.03em", lineHeight: 0.9 };
const lab: React.CSSProperties = { fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: r3(10), letterSpacing: "0.16em", textTransform: "uppercase", color: DARK };
const softBox: React.CSSProperties = { background: "rgba(255,255,255,0.12)", border: "1px solid rgba(255,255,255,0.28)", borderRadius: r3(12) };

function CardFoot({ handle, cta = "Join me on Scorred" }: { handle: string; cta?: string }) {
  return (
    <div style={{ marginTop: "auto", display: "flex", alignItems: "center", justifyContent: "space-between", gap: r3(8), paddingTop: r3(12), borderTop: "1px solid rgba(255,255,255,0.28)" }}>
      <Wordmark height={r3(17)} white />
      <span style={{ fontFamily: "var(--font-mono)", fontWeight: 600, fontSize: r3(9.5), color: "rgba(255,255,255,0.78)", textAlign: "right", lineHeight: 1.35, minWidth: 0, overflow: "hidden" }}>
        <b style={{ display: "block", color: "#fff", fontFamily: "var(--font-body)", fontSize: r3(11) }}>{cta}</b>
        <span style={{ whiteSpace: "nowrap" }}>{cardLink(handle)}</span>
      </span>
    </div>
  );
}

function Mid({ children, center }: { children: React.ReactNode; center?: boolean }) {
  return <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", justifyContent: "center", alignItems: center ? "center" : "stretch", textAlign: center ? "center" : "left" }}>{children}</div>;
}

/* ══ Rank cards (v9 RankAchievementCard; v9's red becomes our #FF2442) ═══ */
export const RANK_NAMES: Record<RankVariant, string> = {
  podium: "Podium finish", rank: "Big rank", climb: "Climbing", board: "Top 5 board", challenge: "Challenge", rankup: "Rank up",
};

export function RankCard({ d }: { d: RankCardData }) {
  const post = false, k = 1;
  const periodLabel = d.period === "all" ? "all time" : "this week";
  const boardLabel = d.period === "all" ? "Lifetime leaderboard" : "Weekly leaderboard";
  const statB: React.CSSProperties = { display: "block", fontFamily: "var(--font-display)", fontWeight: 800, fontSize: r3(20), lineHeight: 1.1, color: "#fff" };
  const statS: React.CSSProperties = { display: "block", fontSize: r3(10.5), color: "rgba(255,255,255,0.78)", marginTop: r3(2) };
  const stat: React.CSSProperties = { ...softBox, padding: `${r3(10 * k)} ${r3(11)}` };

  const who = () => (
    <div style={{ display: "flex", alignItems: "center", gap: r3(10) }}>
      <Initial name={d.name} tierId={d.tier_id} px={40} />
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: r3(14), fontWeight: 700, color: "#fff", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>@{d.handle}</div>
        <div style={{ display: "flex", alignItems: "center", gap: r3(5), marginTop: r3(3) }}>
          <TierTile tierId={d.tier_id} px={18} />
          <span style={{ fontSize: r3(12), color: "rgba(255,255,255,0.82)" }}>{d.tier_name}</span>
        </div>
      </div>
    </div>
  );
  const row = (r: RankRow, key?: number) => (
    <div key={key} style={{ display: "flex", alignItems: "center", gap: r3(10), padding: `${r3(8)} ${r3(10)}`, borderRadius: r3(12), background: r.is_me ? "rgba(20,17,15,0.18)" : "transparent", boxShadow: r.is_me ? `inset 0 0 0 1.5px ${DARK}` : "none" }}>
      <span style={{ width: r3(20), textAlign: "center", fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: r3(13), color: r.is_me ? DARK : "rgba(255,255,255,0.72)" }}>{r.rank}</span>
      <Initial name={r.name} tierId={r.tier_id} px={30} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: r3(13), fontWeight: r.is_me ? 800 : 600, color: "#fff", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{r.is_me ? `@${d.handle}` : firstName(r.name)}</div>
        <div style={{ display: "flex", alignItems: "center", gap: r3(5), marginTop: r3(2) }}>
          <TierTile tierId={r.tier_id} px={13} />
          <span style={{ fontSize: r3(10.5), color: "rgba(255,255,255,0.72)" }}>{r.tier_name}</span>
        </div>
      </div>
      <span style={{ fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: r3(13), color: "#fff" }}>{fmtXP(r.points)}</span>
    </div>
  );
  const me: RankRow = { name: d.name, handle: d.handle, tier_id: d.tier_id, tier_name: d.tier_name, points: d.points, is_me: true, rank: d.rank };

  let body: React.ReactNode;
  if (d.variant === "podium") {
    body = (<>
      <div style={lab}>{boardLabel}</div>
      <Mid center>
        <div style={{ position: "relative", width: r3(150), height: r3(150), borderRadius: "50%", background: "radial-gradient(circle at 35% 30%,#FBE3B0,#E8A33D 62%,#C48420 100%)", display: "flex", alignItems: "center", justifyContent: "center", boxShadow: `0 ${r3(12)} ${r3(28)} rgba(0,0,0,.18), inset 0 0 0 ${r3(6)} rgba(255,255,255,.35)` }}>
          <span style={{ ...big, fontSize: r3(84), color: "#fff", textShadow: "0 2px 6px rgba(0,0,0,.25)" }}>{d.rank}</span>
          <span style={{ position: "absolute", bottom: r3(-10), height: r3(24), padding: `0 ${r3(9)}`, borderRadius: 999, display: "inline-flex", alignItems: "center", background: DARK, color: "#fff", fontSize: r3(11), fontWeight: 700, whiteSpace: "nowrap" }}>{["1st", "2nd", "3rd"][d.rank - 1]} {periodLabel}</span>
        </div>
        <div style={{ fontSize: r3(12.5), color: "rgba(255,255,255,0.82)", marginTop: r3(24) }}>on the Scorred leaderboard</div>
        <div style={{ marginTop: r3(18) }}>{who()}</div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: r3(6), width: "100%", marginTop: r3(18) }}>
          <div style={stat}><b style={statB}>{fmtXP(d.points)}</b><span style={statS}>XP {periodLabel}</span></div>
          <div style={stat}><b style={statB}>Top {d.top_pct || 1}%</b><span style={statS}>on Scorred</span></div>
        </div>
      </Mid>
      <CardFoot handle={d.handle} />
    </>);
  } else if (d.variant === "climb" && d.above) {
    body = (<>
      <div style={lab}>{boardLabel}</div>
      <div style={{ ...big, fontSize: r3(34), marginTop: r3(14), lineHeight: 1, color: "#fff" }}>Climbing<br />the ranks.</div>
      <Mid>
        <div style={{ display: "flex", flexDirection: "column", gap: r3(4) }}>
          {d.rows.filter((r) => r.rank >= d.rank - 1 && r.rank <= d.rank + 1).map((r) => row(r.is_me ? me : r, r.rank))}
        </div>
        <div style={{ ...softBox, marginTop: r3(14), padding: `${r3(11)} ${r3(12)}`, display: "flex", alignItems: "center", gap: r3(9), color: "#fff" }}>
          <TrendingUp style={{ width: r3(18), height: r3(18), flexShrink: 0 }} />
          <span style={{ fontSize: r3(12.5), color: "rgba(255,255,255,0.9)" }}><b style={{ color: "#fff" }}>{fmtXP(d.above.points - d.points + 1)} XP</b> to pass {firstName(d.above.name)} for #{d.rank - 1}</span>
        </div>
      </Mid>
      <CardFoot handle={d.handle} />
    </>);
  } else if (d.variant === "board") {
    const n = post ? 3 : 5;
    const top = d.rows.filter((r) => r.rank <= n);
    const out = d.rank > n;
    body = (<>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
        <span style={{ ...big, fontSize: r3(24), color: "#fff" }}>Top collectors</span>
        <span style={{ ...lab, color: "rgba(255,255,255,0.72)", letterSpacing: "0.08em" }}>{periodLabel}</span>
      </div>
      <Mid>
        <div style={{ display: "flex", flexDirection: "column", gap: r3(3) }}>
          {(out ? top.slice(0, n - 1) : top).map((r) => row(r.is_me ? me : r, r.rank))}
          {out && (<>
            <div style={{ textAlign: "center", letterSpacing: "0.4em", color: "rgba(255,255,255,0.72)", fontSize: r3(11) }}>• • •</div>
            {row(me)}
          </>)}
        </div>
      </Mid>
      <CardFoot handle={d.handle} />
    </>);
  } else if (d.variant === "challenge") {
    body = (<>
      <div style={lab}>{boardLabel}</div>
      <Mid>
        <div style={{ display: "flex", alignItems: "center", gap: r3(8), color: "#fff" }}>
          <Trophy strokeWidth={2.2} style={{ width: r3(22), height: r3(22) }} />
          <span style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: r3(15) }}>Catch me if you can</span>
        </div>
        <div style={{ marginTop: r3(20) }}>{who()}</div>
        <div style={{ display: "flex", alignItems: "baseline", gap: r3(6), marginTop: r3(18) }}>
          <span style={{ ...big, fontSize: r3(80), color: DARK }}>#{d.rank}</span>
          <span style={{ fontSize: r3(13), color: "rgba(255,255,255,0.82)" }}>{periodLabel}</span>
        </div>
        <div style={{ marginTop: r3(16), borderRadius: r3(14), padding: r3(12), border: `1.5px dashed ${DARK}`, background: "rgba(20,17,15,0.18)" }}>
          <div style={{ fontSize: r3(12.5), color: "rgba(255,255,255,0.9)" }}>Beat my <b style={{ color: "#fff" }}>{fmtXP(d.points)} XP</b> {periodLabel}.</div>
          <div style={{ fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: r3(11), color: DARK, marginTop: r3(4) }}>{cardLink(d.handle)}</div>
        </div>
      </Mid>
      <CardFoot handle={d.handle} cta="Join and beat me" />
    </>);
  } else if (d.variant === "rankup") {
    body = (<>
      <div style={{ ...lab, textAlign: "center" }}>New rank unlocked</div>
      <Mid center>
        <div style={{ padding: r3(10), borderRadius: r3(46), background: "rgba(255,255,255,0.85)" }}>
          <TierTile tierId={d.tier_id} px={120} />
        </div>
        <div style={{ fontSize: r3(13), fontWeight: 700, color: "rgba(255,255,255,0.82)", marginTop: r3(20) }}>@{d.handle} is now {article(d.tier_name)}</div>
        <div style={{ ...big, fontSize: r3(Math.min(44, 300 / Math.max(1, d.tier_name.length))), marginTop: r3(4), textTransform: "uppercase", letterSpacing: 0, color: "#fff", whiteSpace: "nowrap" }}>{d.tier_name}</div>
        {d.prev_tier_name && (
          <div style={{ display: "inline-flex", alignItems: "center", gap: r3(6), marginTop: r3(22), height: r3(30), padding: `0 ${r3(13)}`, borderRadius: 999, background: "#FEF3C7", color: "#7A4E00", fontSize: r3(12.5), fontWeight: 700 }}>
            <TrendingUp style={{ width: r3(14), height: r3(14) }} />Levelled up from {d.prev_tier_name}
          </div>
        )}
      </Mid>
      <CardFoot handle={d.handle} />
    </>);
  } else {
    // "rank" — the big number (also the fallback when "climb" has no one above).
    body = (<>
      <div style={lab}>{boardLabel}</div>
      <Mid>
        <div style={{ display: "flex", alignItems: "flex-start", lineHeight: 0.85 }}>
          <span style={{ ...big, fontSize: r3(44), marginTop: r3(10), color: "#fff" }}>#</span>
          <span style={{ ...big, fontSize: r3(d.rank > 99 ? 110 : d.rank > 9 ? 140 : 170), color: DARK, letterSpacing: "-0.06em" }}>{d.rank}</span>
        </div>
        <div style={{ fontSize: r3(14), fontWeight: 700, marginTop: r3(10), color: "#fff" }}>{periodLabel} on Scorred</div>
        <div style={{ marginTop: r3(24) }}>{who()}</div>
        <div style={{ ...stat, marginTop: r3(14), display: "flex", alignItems: "baseline", justifyContent: "space-between" }}>
          <b style={statB}>{fmtXP(d.points)}</b><span style={statS}>XP {periodLabel}</span>
        </div>
      </Mid>
      <CardFoot handle={d.handle} />
    </>);
  }
  return <RedCanvas pad={`${r3(20)} ${r3(20)} ${r3(16)}`}>{body}</RedCanvas>;
}

/** Caption posted with a rank card (v9 RankShareView defaultCaption, verbatim). */
export function rankCaption(d: RankCardData): string {
  const p = d.period === "all" ? "all time" : "this week";
  switch (d.variant) {
    case "podium": return `Finished ${["1st", "2nd", "3rd"][d.rank - 1]} on the Scorred leaderboard ${p}.`;
    case "climb": return `Climbing the Scorred leaderboard: #${d.rank} ${p}.`;
    case "board": return `Made the Scorred leaderboard ${p}.`;
    case "challenge": return `#${d.rank} ${p}. Catch me if you can.`;
    case "rankup": return `Just became ${article(d.tier_name)} ${d.tier_name} on Scorred.`;
    default: return `#${d.rank} on the Scorred leaderboard ${p}.`;
  }
}

/* ══ Badge cards (v9 BadgeAchievementCard) ═════════════════════════════ */
export const BADGE_NAMES: Record<BadgeVariant, string> = { unlocked: "Achievement unlocked", tally: "Badge count", case: "Trophy case" };

export function badgeName(b: CardBadge): string {
  return b.type === "season" ? `${TIER_WORD[b.tier] ?? "Season"} Badge` : b.name;
}
export function badgeKey(b: CardBadge): string {
  return b.type === "season" ? `season-${b.tier || "finalist"}` : `${b.type}-${b.code}`;
}
function badgeSub(b: CardBadge): string {
  if (b.type === "season") return `${BADGE_PLACE[b.tier] ?? "Top 10"} · Weekly league${b.period ? ` · ${b.period}` : ""}`;
  return b.type === "first_start" ? "Permanent badge · never expires" : "Lifetime rank on Scorred";
}

/** v9 BsMedal: season = metal medallion (a Lucide medal, no emoji), First Start = coloured
 *  square, rank = the tier tile. `px` is in 300-wide card units. */
export function BadgeMedal({ b, px, tierId, abs }: { b: CardBadge; px: number; tierId: string; abs?: boolean }) {
  const U = abs ? (n: number) => `${n}px` : r3;
  if (b.type === "rank") {
    if (abs) {
      const c = TIER_HEX[b.code] ?? TIER_HEX.rookie; const Icon = (TIER_VIS[b.code] ?? TIER_VIS.rookie).Icon;
      return <div style={{ width: px, height: px, borderRadius: px * 0.3, background: c, color: "#fff", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon size={px * 0.5} /></div>;
    }
    return <TierTile tierId={b.code || tierId} px={px} />;
  }
  if (b.type === "first_start") {
    const Icon = FIRST_START_ICON[b.code as keyof typeof FIRST_START_ICON] ?? Award;
    return (
      <div style={{ width: U(px), height: U(px), borderRadius: U(px * 0.3), flexShrink: 0, background: FIRST_START_HEX[b.code] ?? DARK, color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", boxShadow: `0 ${U(px * 0.06)} ${U(px * 0.16)} rgba(0,0,0,.28), inset 0 0 0 ${U(Math.max(1.5, px * 0.04))} rgba(255,255,255,.18)` }}>
        <Icon strokeWidth={2.2} style={{ width: "50%", height: "50%" }} />
      </div>
    );
  }
  const m = HEX_BADGE[b.tier] ?? HEX_BADGE.finalist;
  return (
    <div style={{ width: U(px), height: U(px), borderRadius: "50%", flexShrink: 0, position: "relative", display: "flex", alignItems: "center", justifyContent: "center", background: m.fill, color: m.ink, boxShadow: `inset 0 0 0 ${U(Math.max(1.5, px * 0.055))} ${m.ring}, 0 ${U(px * 0.06)} ${U(px * 0.16)} rgba(0,0,0,.25)` }}>
      <span style={{ position: "absolute", top: "8%", left: "14%", width: "46%", height: "38%", borderRadius: "50%", background: "rgba(255,255,255,0.4)", filter: "blur(1px)" }} />
      <Medal strokeWidth={2.2} style={{ position: "relative", width: "46%", height: "46%" }} />
    </div>
  );
}

export function BadgeCard({ d }: { d: BadgeCardData }) {
  const b = d.badge, name = badgeName(b);
  const head: React.CSSProperties = { fontFamily: "var(--font-display)", fontWeight: 900, textTransform: "uppercase", letterSpacing: "-0.03em", lineHeight: 0.9, color: "#fff", margin: 0 };
  const lab9: React.CSSProperties = { fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: r3(9.5), letterSpacing: "0.16em", textTransform: "uppercase" };
  const top = (left: string, right: string) => (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: r3(8) }}>
      <span style={{ ...lab9, display: "inline-flex", alignItems: "center", height: r3(20), padding: `0 ${r3(8)}`, borderRadius: 999, background: DARK, color: "#fff" }}>{left}</span>
      <span style={{ ...lab9, color: "rgba(255,255,255,.8)" }}>{right}</span>
    </div>
  );
  const foot = (cta = "Join me on Scorred") => (
    <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: r3(8), paddingTop: r3(12), marginTop: r3(12), borderTop: "1px solid rgba(255,255,255,.3)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: r3(9), minWidth: 0 }}>
        <Initial name={d.name} tierId={d.tier_id} px={34} />
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: r3(13.5), fontWeight: 700, color: "#fff", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>@{d.handle}</div>
          <div style={{ display: "flex", alignItems: "center", gap: r3(5), marginTop: r3(3) }}>
            <TierTile tierId={d.tier_id} px={14} />
            <span style={{ fontSize: r3(11), color: "rgba(255,255,255,.85)" }}>{d.tier_name}</span>
          </div>
        </div>
      </div>
      <span style={{ textAlign: "right", lineHeight: 1.3, display: "flex", flexDirection: "column", alignItems: "flex-end", gap: r3(3), minWidth: 0 }}>
        <Wordmark height={r3(15)} white />
        <span style={{ fontFamily: "var(--font-mono)", fontWeight: 600, fontSize: r3(8.5), color: "rgba(255,255,255,.85)", whiteSpace: "nowrap" }}>{cta}</span>
        <span style={{ fontFamily: "var(--font-mono)", fontWeight: 600, fontSize: r3(8.5), color: "#fff", whiteSpace: "nowrap" }}>{cardLink(d.handle)}</span>
      </span>
    </div>
  );
  const chip = (bg: string, fg: string, Icon: typeof Zap, txt: string) => (
    <span style={{ display: "inline-flex", alignItems: "center", gap: r3(5), height: r3(24), padding: `0 ${r3(10)}`, borderRadius: 999, background: bg, color: fg, fontSize: r3(11), fontWeight: 700, whiteSpace: "nowrap" }}>
      <Icon style={{ width: r3(12), height: r3(12) }} />{txt}
    </span>
  );
  const perk = b.type === "season" ? chip("#FEF3C7", "#7A4E00", Zap, `+${b.bonus_xp} bonus XP`)
    : b.type === "first_start" ? chip(DARK, "#fff", Award, "Forever on my profile") : chip(DARK, "#fff", TrendingUp, "Lifetime rank");
  const fitName = r3(Math.min(30, (230 / Math.max(8, name.length)) * 1.9));

  let body: React.ReactNode;
  if (d.variant === "tally" && b.type === "season") {
    body = (<>
      {top("Trophy count", "Weekly league")}
      <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", justifyContent: "center" }}>
        <div style={{ display: "flex", alignItems: "center", gap: r3(12) }}>
          <BadgeMedal b={b} px={64} tierId={d.tier_id} />
          <span style={{ ...head, fontSize: r3(d.count > 99 ? 76 : d.count > 9 ? 104 : 140), lineHeight: 0.8 }}>{d.count}<span style={{ color: DARK }}>×</span></span>
        </div>
        <h2 style={{ ...head, fontSize: r3(40), marginTop: r3(16) }}>{TIER_WORD[b.tier] ?? name}<br />badges.</h2>
        <div style={{ fontSize: r3(12.5), color: "rgba(255,255,255,.9)", marginTop: r3(10), lineHeight: 1.4 }}>{BADGE_PLACE[b.tier] ?? "Top 10"} finishes in the weekly league, and counting.</div>
      </div>
      {foot("Think you can beat it?")}
    </>);
  } else if (d.variant === "case") {
    body = (<>
      {top("Trophy case", `${d.groups.length} types`)}
      <h2 style={{ ...head, fontSize: r3(42), marginTop: r3(14) }}>My<br />collection.</h2>
      <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", justifyContent: "center", marginTop: r3(12) }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: r3(6) }}>
          {d.groups.slice(0, 6).map((g) => {
            const on = badgeKey(g.badge) === badgeKey(b);
            return (
              <div key={badgeKey(g.badge)} style={{ position: "relative", display: "flex", flexDirection: "column", alignItems: "center", gap: r3(6), padding: `${r3(10)} ${r3(2)} ${r3(8)}`, borderRadius: r3(12), boxShadow: on ? "inset 0 0 0 1.5px #fff" : "none" }}>
                <BadgeMedal b={g.badge} px={40} tierId={d.tier_id} />
                <span style={{ fontSize: r3(10), fontWeight: 700, color: "#fff", lineHeight: 1.15, maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{g.badge.type === "season" ? TIER_WORD[g.badge.tier] : g.badge.name}</span>
                {g.count > 1 && (
                  <span style={{ position: "absolute", top: r3(4), right: r3(6), minWidth: r3(18), height: r3(16), padding: `0 ${r3(4)}`, boxSizing: "border-box", borderRadius: 999, background: DARK, color: "#fff", fontFamily: "var(--font-mono)", fontSize: r3(9), fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center" }}>{g.count}</span>
                )}
              </div>
            );
          })}
        </div>
        <div style={{ display: "flex", gap: r3(16), marginTop: r3(12) }}>
          {([[d.season_wins, "season wins"], [d.groups.length, "badge types"]] as const).map(([n, l]) => (
            <div key={l} style={{ display: "flex", alignItems: "baseline", gap: r3(5) }}>
              <b style={{ fontFamily: "var(--font-display)", fontWeight: 900, fontSize: r3(26), color: "#fff", lineHeight: 1 }}>{n}</b>
              <span style={{ ...lab9, color: "rgba(255,255,255,.85)" }}>{l}</span>
            </div>
          ))}
        </div>
      </div>
      {foot()}
    </>);
  } else {
    body = (<>
      {top(d.fresh ? "New badge" : "Badge", b.type === "season" ? "Weekly league" : "Scorred")}
      <h2 style={{ ...head, fontSize: r3(46), marginTop: r3(14) }}>{d.fresh ? <>I just<br />earned it.</> : <>Badge<br />earned.</>}</h2>
      <div style={{ flex: 1, minHeight: 0, display: "flex", alignItems: "center", marginTop: r3(14) }}>
        <div style={{ width: "100%", padding: `${r3(18)} ${r3(14)} ${r3(16)}`, boxSizing: "border-box", display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center" }}>
          <BadgeMedal b={b} px={84} tierId={d.tier_id} />
          <div style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: fitName, letterSpacing: "-0.02em", lineHeight: 1.05, color: "#fff", marginTop: r3(12), whiteSpace: "nowrap" }}>{name}</div>
          <div style={{ fontSize: r3(11.5), color: "rgba(255,255,255,.85)", marginTop: r3(4) }}>{badgeSub(b)}</div>
          <div style={{ marginTop: r3(12) }}>{perk}</div>
        </div>
      </div>
      {foot()}
    </>);
  }
  return <RedCanvas pad={`${r3(18)} ${r3(18)} ${r3(14)}`}>{body}</RedCanvas>;
}

/** Caption posted with a badge card (v9 BadgeShareView caption, verbatim). */
export function badgeCaption(d: BadgeCardData): string {
  const b = d.badge, name = badgeName(b);
  if (d.variant === "tally" && b.type === "season") return `${d.count}× ${TIER_WORD[b.tier] ?? name} badges on Scorred and counting.`;
  if (d.variant === "case") return "My Scorred trophy case so far.";
  if (d.fresh) return `Just earned the ${name} on Scorred.`;
  if (b.type === "first_start") return `${name} on Scorred. Permanent — never expires.`;
  if (b.type === "rank") return `Just became ${article(name)} ${name} on Scorred.`;
  return `Earned the ${name} on Scorred — ${(BADGE_PLACE[b.tier] ?? "Top 10").toLowerCase()} in the weekly league.`;
}

/* ══ A posted card, drawn back in the feed / on the post page (v9 ShareCardArt) ══ */
export function ShareCardArt({ card, width }: { card: ShareCardData; width?: number }) {
  if (card.kind === "shelf") {
    return width ? <ScaleTo w={SHELF_CARD_W} width={width}><ShelfCard d={card} /></ScaleTo> : <FitShelf d={card} />;
  }
  const inner = card.kind === "item" ? <ItemCard d={card} />
    : card.kind === "collection" ? <CollectionCard d={card} />
    : card.kind === "rank" ? <RankCard d={card} />
    : card.kind === "badge" ? <BadgeCard d={card} /> : null;
  return width ? <div style={{ width }}>{inner}</div> : inner;
}

/* ══ Badge card data from the trophy case (v9 bsData / allBadgesOf) ═══════ */
export interface TrophyInput {
  first_start: { id: string; name: string } | null;
  badges: { id: string; tier: string; kind: string; period: string; bonus_xp: number }[];
}
/** Every badge you hold: First Start, each season badge, and always your rank badge. */
export function allCardBadges(t: TrophyInput, tier: { id: string; name: string }): (CardBadge & { id?: string })[] {
  return [
    ...(t.first_start ? [{ type: "first_start" as const, code: t.first_start.id, name: t.first_start.name }] : []),
    ...t.badges.map((b) => ({ type: "season" as const, id: b.id, tier: b.tier || "finalist", kind: b.kind, period: b.period, bonus_xp: b.bonus_xp })),
    { type: "rank" as const, code: tier.id, name: tier.name },
  ];
}
/** The 2–3 cards for one badge: unlocked, tally (only when you hold more than one), case. */
export function badgeCardsFor(t: TrophyInput, tier: { id: string; name: string }, pick: CardBadge, fresh: boolean, who: { handle: string; name: string }): BadgeCardData[] {
  const all = allCardBadges(t, tier);
  const groups: { badge: CardBadge; count: number }[] = [];
  for (const b of all) {
    const { id: _drop, ...clean } = b as CardBadge & { id?: string };
    void _drop;
    const g = groups.find((x) => badgeKey(x.badge) === badgeKey(clean));
    if (g) g.count++; else groups.push({ badge: clean, count: 1 });
  }
  const count = groups.find((g) => badgeKey(g.badge) === badgeKey(pick))?.count ?? 1;
  const base = {
    kind: "badge" as const, fresh, badge: pick, count, groups, season_wins: t.badges.length,
    handle: who.handle, name: who.name, tier_id: tier.id, tier_name: tier.name,
  };
  const variants: BadgeVariant[] = ["unlocked", ...(count > 1 && pick.type === "season" ? ["tally" as const] : []), "case"];
  return variants.map((variant) => ({ ...base, variant }));
}

/** The shelf card scaled to whatever width its column has (feed tiles, post page). */
function FitShelf({ d }: { d: ShelfCardData }) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return <div ref={ref} style={{ width: "100%" }}>{w > 0 && <ScaleTo w={SHELF_CARD_W} width={w}><ShelfCard d={d} /></ScaleTo>}</div>;
}

/* ══ Feed-grid covers for rank / badge posts (v9 FtRankTile / FtBadgeTile): three big
   facts, nothing tiny. The full card shows on the post page. ══ */
export function FeedShareCover({ card }: { card: ShareCardData }) {
  if (card.kind === "rank") {
    return (
      <div style={{ background: "var(--stamp-red)", color: "#fff", padding: "14px 12px 13px", display: "flex", flexDirection: "column", gap: 2 }}>
        <span style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 11.5, fontWeight: 700, letterSpacing: "0.04em", textTransform: "uppercase", opacity: 0.92 }}>
          <Trophy size={13} strokeWidth={2.2} />{card.period === "all" ? "Lifetime leaderboard" : "Weekly leaderboard"}
        </span>
        <span style={{ fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 64, lineHeight: 1, letterSpacing: "-0.04em", marginTop: 8 }}>#{card.rank}</span>
        <span style={{ fontSize: 13, fontWeight: 600, marginTop: 2 }}>{card.period === "all" ? "all time" : "this week"}</span>
        <span style={{ display: "inline-flex", alignSelf: "flex-start", alignItems: "center", gap: 5, marginTop: 10, padding: "4px 9px", borderRadius: 999, background: "rgba(0,0,0,0.2)", fontFamily: "var(--font-mono)", fontSize: 12, fontWeight: 700 }}>
          {fmtXP(card.points)} XP
        </span>
      </div>
    );
  }
  if (card.kind === "badge") {
    const isCase = card.variant === "case";
    return (
      <div style={{ background: "var(--ink)", color: "#fff", padding: "14px 12px 14px", display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", gap: 4 }}>
        <span style={{ alignSelf: "flex-start", display: "flex", alignItems: "center", gap: 5, fontSize: 11.5, fontWeight: 700, letterSpacing: "0.04em", textTransform: "uppercase", color: "var(--grail-gold)" }}>
          <Award size={13} strokeWidth={2.2} />{isCase ? "Trophy case" : "Badge earned"}
        </span>
        <div style={{ margin: "12px 0 6px", display: "flex" }}><BadgeMedal abs b={card.badge} px={58} tierId={card.tier_id} /></div>
        <span style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 17, lineHeight: 1.15, letterSpacing: "-0.02em" }}>{isCase ? `${card.groups.length} badges` : badgeName(card.badge)}</span>
        <span style={{ fontSize: 12, opacity: 0.75, lineHeight: 1.3 }}>{isCase ? "on my Scorred profile" : badgeSub(card.badge)}</span>
      </div>
    );
  }
  return <ShareCardArt card={card} />;
}

/** True when a post's share_card is one we know how to draw. */
export function isShareCard(c: unknown): c is ShareCardData {
  const k = (c as { kind?: string } | null)?.kind;
  return k === "item" || k === "collection" || k === "shelf" || k === "rank" || k === "badge";
}

/** A posted card on the post page / in post lists (v9 PostDetail :36-44): 62% wide
 *  (rank / badge story cards 58%, 4:5 cards 72%), radius 16, soft shadow + hairline. */
export function ShareCardFigure({ card }: { card: ShareCardData }) {
  const w = card.kind === "shelf" ? "86%" : card.kind === "collection" ? "72%"
    : card.kind === "item" ? (card.fmt === "story" ? "58%" : "72%") : "58%";
  return (
    <div style={{ width: w, maxWidth: 360, borderRadius: 16, overflow: "hidden", boxShadow: "0 8px 20px rgba(0,0,0,.1), 0 0 0 1px var(--border)" }}>
      <ShareCardArt card={card} />
    </div>
  );
}
