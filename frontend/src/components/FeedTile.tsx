"use client";

/**
 * Home feed tiles — port of design_v9 FeedTile.jsx (RedNote-style 2-column grid).
 * Every post type uses ONE frame: cover (photo, or a generated cover for text posts,
 * polls, listings) → 2-line title → author + likes. Tapping opens the full post /
 * listing. Columns are balanced by estimated height (FeedGrid).
 *
 * Adaptations to our data:
 *  - Official (staff) posts render as normal tiles with the Scorred mark + "Scorred"
 *    byline (we retired the AdminCard "release" format — official posts are posts).
 *  - Share-to-feed showcase posts (ref_listing) render as the listing tile with the
 *    caption as the title (v9 `listing-share`).
 *  - Share-card posts (posts.share_card): rank / badge posts get a three-fact cover,
 *    item / collection / shelf posts show the card itself (v9 FeedTile.jsx:109-115).
 *  - Cover ratios use v9's per-id hash (photos are cropped to fit, like the prototype).
 */

import { memo, useState } from "react";
import { useRouter } from "next/navigation";
import { Heart } from "lucide-react";
import { api } from "@/lib/api";
import { Avatar, Money, ProductPhoto, SealMark } from "@/components/ui";
import { conditionLabel } from "@/lib/catalog";
import { refTone, type ApiListing, type ApiPost } from "@/components/cards";
import { FeedShareCover, isShareCard } from "@/components/ShareCards";
import { haptic } from "@/lib/haptics";

export type FeedItem =
  | { t: "post"; key: string; data: ApiPost }
  | { t: "listing"; key: string; data: ApiListing };

const TINT: Record<string, [string, string]> = {
  figures: ["var(--stamp-red-soft)", "var(--stamp-red-deep)"],
  diecast: ["var(--verified-teal-soft)", "var(--verified-teal)"],
  kits: ["oklch(94% 0.04 150)", "var(--forest)"],
  designer: ["var(--plum-soft)", "var(--plum)"],
  tcg: ["var(--grail-gold-soft)", "var(--grail-gold-deep)"],
  general: ["var(--bone)", "var(--ink)"],
};
const RATIOS = ["3/4", "4/5", "1/1", "4/5", "3/4", "5/4"];
const hash = (s: string) => { let h = 0; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) | 0; return Math.abs(h); };
const ratioFor = (id: string) => RATIOS[hash(id) % RATIOS.length];
/** Title → "Looking for: X" → first sentence of the body. */
const titleOf = (p: ApiPost) =>
  p.title || (p.type === "iso" && p.iso_item ? `Looking for: ${p.iso_item}` : "") || (p.body || "").split(/(?<=[.!?])\s/)[0];

function Badge({ children, bg = "rgba(20,17,15,0.62)", fg = "#fff" }: { children: React.ReactNode; bg?: string; fg?: string }) {
  return (
    <span style={{ position: "absolute", top: 7, left: 7, zIndex: 1, fontFamily: "var(--font-mono)", fontSize: 9, fontWeight: 700, letterSpacing: ".06em", textTransform: "uppercase", padding: "3px 6px", borderRadius: 5, background: bg, color: fg }}>
      {children}
    </span>
  );
}
function Chip({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <span style={{ position: "absolute", bottom: 7, left: 7, zIndex: 1, fontFamily: "var(--font-mono)", fontSize: 12, fontWeight: 700, padding: "4px 7px", borderRadius: 6, background: "var(--paper)", color: "var(--ink)", whiteSpace: "nowrap", ...style }}>
      {children}
    </span>
  );
}
function Cover({ tone, ratio, src, children }: { tone: string; ratio: string; src?: string | null; children?: React.ReactNode }) {
  return (
    <div style={{ position: "relative" }}>
      <ProductPhoto tone={tone} ratio={ratio} src={src} rounded={0} />
      {children}
    </div>
  );
}

/** The shared tile frame. Byline: avatar + @handle, or the Scorred mark for official posts.
 *  A clickable block (not an <a>) because likes and poll votes are buttons inside it. */
function Frame({ href, cover, title, author, meta }: {
  href: string; cover: React.ReactNode; title?: string | null;
  author: { official?: boolean; handle: string | null; name: string | null; avatar: string | null };
  meta?: React.ReactNode;
}) {
  const router = useRouter();
  return (
    <div role="link" tabIndex={0} aria-label={title ?? undefined} className="ch-feed-tile"
      onClick={() => router.push(href)}
      onKeyDown={(e) => { if (e.key === "Enter") router.push(href); }}
      style={{ background: "var(--card-surface)", borderRadius: 12, overflow: "hidden", boxShadow: "var(--card-shadow)", marginBottom: 8, cursor: "pointer" }}>
      {cover}
      {title && (
        <div style={{ padding: "8px 9px 0", fontSize: 12.5, fontWeight: 600, lineHeight: 1.32, color: "var(--ink)", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
          {title}
        </div>
      )}
      <div style={{ display: "flex", alignItems: "center", gap: 5, padding: "6px 9px 9px", fontSize: 11, color: "var(--ink-faint)" }}>
        {author.official ? <SealMark size={17} /> : <Avatar name={author.name ?? author.handle ?? "?"} photo={author.avatar} size={17} />}
        <span style={{ flex: 1, minWidth: 0, overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>
          {author.official ? "Scorred" : author.handle ? `@${author.handle}` : author.name ?? ""}
        </span>
        {meta}
      </div>
    </div>
  );
}

/** Like count + heart on the tile — likes from the grid without opening the post. */
function TileLike({ post }: { post: ApiPost }) {
  const [liked, setLiked] = useState(!!post.is_liked);
  const [count, setCount] = useState(post.likes_count || 0);
  const [busy, setBusy] = useState(false);
  const toggle = async (e: React.MouseEvent) => {
    e.preventDefault(); e.stopPropagation();
    if (busy) return;
    haptic();
    const next = !liked;
    setLiked(next); setCount((n) => n + (next ? 1 : -1)); setBusy(true);
    try { await api.post(`/posts/${post.id}/like`); }
    catch { setLiked(!next); setCount((n) => n + (next ? -1 : 1)); }
    finally { setBusy(false); }
  };
  return (
    <button type="button" onClick={toggle} aria-label={liked ? "Unlike" : "Like"} aria-pressed={liked}
      style={{ display: "flex", alignItems: "center", gap: 3, border: 0, background: "none", padding: 0, cursor: "pointer", fontFamily: "var(--font-body)", fontSize: 11, color: liked ? "var(--stamp-red-ink)" : "var(--ink-faint)" }}>
      <Heart size={13} strokeWidth={liked ? 2.4 : 1.8} fill={liked ? "var(--stamp-red)" : "none"} />{count}
    </button>
  );
}

/** Poll as the tile's cover: first 3 options, vote from the grid (locks after one vote). */
function TilePoll({ post }: { post: ApiPost }) {
  const labels = Object.keys(post.poll_options ?? {});
  const [vote, setVote] = useState<number | null>(post.my_poll_vote ?? null);
  const [counts, setCounts] = useState<number[]>(labels.map((l) => Number((post.poll_options ?? {})[l]) || 0));
  const total = counts.reduce((s, v) => s + v, 0);
  const cast = async (e: React.MouseEvent, i: number) => {
    e.preventDefault(); e.stopPropagation();
    if (vote != null) return;
    haptic();
    setVote(i); setCounts((c) => c.map((v, j) => (j === i ? v + 1 : v)));
    try { await api.post(`/posts/${post.id}/poll-vote`, { option_index: i }); }
    catch { setVote(null); setCounts((c) => c.map((v, j) => (j === i ? v - 1 : v))); }
  };
  return (
    <div style={{ padding: "11px 10px 2px", display: "flex", flexDirection: "column", gap: 6 }}>
      <span style={{ alignSelf: "flex-start", fontFamily: "var(--font-mono)", fontSize: 9, fontWeight: 700, letterSpacing: ".06em", textTransform: "uppercase", padding: "3px 6px", borderRadius: 5, background: "var(--plum)", color: "#fff" }}>Poll</span>
      <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 13.5, lineHeight: 1.3, color: "var(--ink)", display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{titleOf(post)}</div>
      {labels.slice(0, 3).map((label, i) => {
        const pct = total ? Math.round((counts[i] / total) * 100) : 0;
        return (
          <button key={label} type="button" onClick={(e) => cast(e, i)} style={{ position: "relative", height: 30, borderRadius: 8, overflow: "hidden", cursor: vote == null ? "pointer" : "default", textAlign: "left",
            border: `1px solid ${vote === i ? "var(--plum)" : "var(--border-strong)"}`, background: "var(--paper)", padding: "0 8px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, fontFamily: "var(--font-body)" }}>
            {vote != null && <span style={{ position: "absolute", inset: 0, width: `${pct}%`, background: "var(--plum-soft)" }} />}
            <span style={{ position: "relative", fontSize: 11.5, fontWeight: 600, color: "var(--ink)", overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>{label}</span>
            {vote != null && <span style={{ position: "relative", fontFamily: "var(--font-mono)", fontSize: 11, fontWeight: 700, color: "var(--ink-mute)" }}>{pct}%</span>}
          </button>
        );
      })}
      <div style={{ fontFamily: "var(--font-mono)", fontSize: 10.5, color: "var(--ink-faint)" }}>
        {total} votes{labels.length > 3 ? ` · +${labels.length - 3} more` : ""}
      </div>
    </div>
  );
}

/** Memoised: loading another page must not re-render every tile already on the feed. */
export const FeedTile = memo(function FeedTile({ x }: { x: FeedItem }) {
  if (x.t === "listing") {
    const l = x.data;
    const cond = conditionLabel(l.condition, l.category)?.split(" · ")[0] ?? "";
    return (
      <Frame href={`/listing/${l.id}`} title={l.title}
        author={{ handle: l.handle, name: l.name, avatar: l.avatar_url }}
        cover={<Cover tone={refTone(l.sku)} ratio={ratioFor(l.id)} src={l.cover_url ?? l.photos?.[0]}>
          <Badge bg="var(--verified-teal)">For sale</Badge>
          <Chip><Money value={Math.round(l.price / 100)} /></Chip>
        </Cover>}
        meta={<span style={{ fontFamily: "var(--font-mono)" }}>{cond}</span>} />
    );
  }

  const p = x.data;
  const author = { official: !!p.is_official, handle: p.handle, name: p.name, avatar: p.avatar_url };
  const href = `/post/${p.id}`;
  const like = <TileLike post={p} />;

  // Share-to-feed showcase: the listing tile, titled by the caption.
  if (p.ref_listing) {
    const l = p.ref_listing;
    return (
      <Frame href={`/listing/${l.id}`} title={p.body || l.title} author={author}
        cover={<Cover tone="ink" ratio={ratioFor(l.id)} src={l.cover_url}>
          <Badge bg="var(--verified-teal)">For sale</Badge>
          <Chip><Money value={Math.round(l.price / 100)} /></Chip>
        </Cover>}
        meta={<span style={{ fontFamily: "var(--font-mono)" }}>{conditionLabel(l.condition)?.split(" · ")[0] ?? ""}</span>} />
    );
  }

  if (isShareCard(p.share_card)) {
    return (
      <Frame href={href} title={p.title || p.body} author={author} meta={like}
        cover={<div style={{ position: "relative", borderRadius: "12px 12px 0 0", overflow: "hidden", pointerEvents: "none" }}><FeedShareCover card={p.share_card} /></div>} />
    );
  }

  const src = p.images?.[0] ?? null;
  const tone = refTone(p.ref_sku ?? null);

  if (p.type === "poll" && p.poll_options) {
    return <Frame href={href} author={author} meta={like} cover={<TilePoll post={p} />} />;
  }
  if (p.type === "iso") {
    return (
      <Frame href={href} title={titleOf(p)} author={author} meta={like}
        cover={<Cover tone={tone} ratio="1/1" src={src}>
          <Badge bg="var(--stamp-red)">Looking for</Badge>
          {p.iso_budget ? <Chip>Up to <Money value={Math.round(p.iso_budget / 100)} /></Chip> : null}
        </Cover>} />
    );
  }
  if (!src) {
    // Text-only post: a generated cover in the category's tint.
    const [bg, fg] = TINT[p.category ?? "general"] ?? TINT.general;
    const stars = p.type === "review" && p.review_rating ? p.review_rating : 0;
    return (
      <Frame href={href} author={author} meta={like}
        cover={<div style={{ position: "relative", background: bg, color: fg, padding: "32px 12px 14px" }}>
          <Badge bg={fg}>{p.type === "review" ? "Review" : "Discussion"}</Badge>
          {stars ? <div style={{ fontFamily: "var(--font-mono)", fontSize: 12, fontWeight: 700, marginBottom: 6 }}>{"★".repeat(stars)}{"☆".repeat(5 - stars)}</div> : null}
          <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 15.5, lineHeight: 1.28, letterSpacing: "-.01em", display: "-webkit-box", WebkitLineClamp: 6, WebkitBoxOrient: "vertical", overflow: "hidden", textWrap: "pretty" }}>
            {p.body || p.title}
          </div>
        </div>} />
    );
  }
  const stars = p.type === "review" && p.review_rating ? p.review_rating : 0;
  return (
    <Frame href={href} title={titleOf(p)} author={author} meta={like}
      cover={<Cover tone={tone} ratio={ratioFor(p.id)} src={src}>
        {p.type === "review" && <Badge bg="var(--grail-gold)" fg="var(--ink)">Review</Badge>}
        {stars ? <Chip style={{ background: "rgba(20,17,15,0.62)", color: "var(--grail-gold)", fontSize: 11 }}>{"★".repeat(stars)}{"☆".repeat(5 - stars)}</Chip> : null}
        {p.images.length > 1 && (
          <span style={{ position: "absolute", top: 7, right: 7, fontFamily: "var(--font-mono)", fontSize: 10, fontWeight: 700, padding: "3px 6px", borderRadius: 5, background: "rgba(20,17,15,0.62)", color: "#fff" }}>
            1/{p.images.length}
          </span>
        )}
      </Cover>} />
  );
}, (a, b) => a.x.key === b.x.key && a.x.data === b.x.data);

/**
 * Real tile heights from the last time the feed was open. Off-screen tiles aren't laid out
 * (content-visibility), so after coming back from a post the browser would guess the height
 * of every tile above you and restore the scroll to the wrong place. The feed saves these
 * in its snapshot and puts them back before the tiles render. Heights only hold for the
 * column width they were measured at.
 */
let savedHeights: Record<string, number> = {};
const columnWidth = () => document.querySelector("main")?.clientWidth ?? 0;

export interface TileHeights { width: number; byKey: Record<string, number> }

export function measureTiles(): TileHeights {
  const byKey: Record<string, number> = {};
  document.querySelectorAll<HTMLElement>("[data-tile]").forEach((el) => {
    byKey[el.dataset.tile!] = (el.firstElementChild as HTMLElement | null)?.offsetHeight ?? 0;
  });
  return { width: columnWidth(), byKey };
}
export function restoreTileHeights(h: TileHeights | undefined): void {
  savedHeights = h && h.width === columnWidth() ? h.byKey : {};
}

/** Rough height (px at a ~180px column) — balances the two columns, and stands in for a
 *  tile that hasn't been drawn yet. */
function estimate(x: FeedItem): number {
  if (x.t === "listing") return 260;
  const p = x.data;
  if (p.ref_listing) return 260;
  if (isShareCard(p.share_card)) {
    const k = p.share_card.kind;
    return k === "rank" || k === "badge" ? 260 : k === "shelf" ? 300 : k === "item" ? 360 : 280;
  }
  if (p.type === "poll") return 200;
  if (!p.images?.length) return 200;
  const [w, h] = ratioFor(p.id).split("/").map(Number);
  return 180 * (h / w) + 60;
}

/** Two columns, each new tile going to the shorter one. */
export function FeedGrid({ items }: { items: FeedItem[] }) {
  const L: FeedItem[] = [], R: FeedItem[] = [];
  let hl = 0, hr = 0;
  for (const x of items) {
    const h = estimate(x);
    if (hl <= hr) { L.push(x); hl += h; } else { R.push(x); hr += h; }
  }
  const col = (arr: FeedItem[]) => (
    <div style={{ flex: 1, minWidth: 0 }}>
      {arr.map((x) => (
        <div key={x.key} data-tile={x.key} style={{ "--tile-h": `${savedHeights[x.key] || Math.round(estimate(x))}px` } as React.CSSProperties}>
          <FeedTile x={x} />
        </div>
      ))}
    </div>
  );
  return <div style={{ display: "flex", gap: 8, padding: "0 8px" }}>{col(L)}{col(R)}</div>;
}
