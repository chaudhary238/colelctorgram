"use client";

/**
 * v9 share sheets — ShareCardSheet (item "Share card" / "Show it off"), the "Share your
 * collection" sheet with its Collection card | Shelf card tabs (ShareCardSheet mode
 * collection + ShelfShareSheet), and the pieces the rank / badge screens reuse:
 * PostToFeedButton and ShareTargets.
 *
 * Founder 2026-12-17: our brand on the cards; item cards get "Post to Scorred feed" too;
 * the outside targets make a real PNG (Instagram / WhatsApp / More = the phone's share
 * sheet with the image attached; Save image = download).
 */

import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { X, Camera, MessageCircle, Download, Share2, Loader2 } from "lucide-react";
import { fireToast } from "@/components/gamification";
import {
  ItemCard, CollectionCard, ShelfCard, ScaleTo, SHELF_CARD_W, CARD_STYLES, CARD_FORMATS,
  type ItemCardData, type CollectionCardData, type ShelfCardData, type CardStyleId, type CardFmtId, type ShareCardData,
} from "@/components/ShareCards";
import { HEADLINE_MAX, cleanHeadline, headlineOr, shareCardImage, postShareCard, type ShareTarget } from "@/lib/shareCard";
import { PHOTO_ACCEPT, isPhoto, uploadImage, viewable } from "@/lib/image";
import { cdnImg } from "@/lib/cdn";

/* ── shell ─────────────────────────────────────────────────────────────── */
export function SheetShell({ title, sub, onClose, children, footer }: {
  title: string; sub: string; onClose: () => void; children: React.ReactNode; footer: React.ReactNode;
}) {
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label={title}>
      <div onClick={onClose} style={{ position: "absolute", inset: 0, background: "rgba(20,17,15,0.55)" }} />
      <div className="relative w-full sm:rounded-[20px]" style={{ maxWidth: 480, maxHeight: "94dvh", display: "flex", flexDirection: "column", background: "var(--paper)", borderRadius: "20px 20px 0 0", boxShadow: "var(--shadow-4)" }}>
        <div style={{ padding: "10px 18px 10px", borderBottom: "1px solid var(--border)" }}>
          <div style={{ width: 38, height: 4, borderRadius: 2, background: "var(--border-strong)", margin: "0 auto 12px" }} />
          <div style={{ display: "flex", alignItems: "center" }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 18 }}>{title}</div>
              <div style={{ fontSize: 12, color: "var(--ink-faint)", marginTop: 1 }}>{sub}</div>
            </div>
            <button type="button" onClick={onClose} aria-label="Close" style={{ width: 32, height: 32, borderRadius: 9, border: "1px solid var(--border)", background: "transparent", color: "var(--ink-mute)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <X size={17} />
            </button>
          </div>
        </div>
        <div style={{ flex: 1, overflowY: "auto", padding: "14px 18px 4px" }}>{children}</div>
        <div style={{ padding: "12px 18px calc(18px + env(safe-area-inset-bottom))", borderTop: "1px solid var(--border)" }}>{footer}</div>
      </div>
    </div>,
    document.body,
  );
}

/* ── v9 HeadlineInput ─────────────────────────────────────────────────── */
export function HeadlineInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  const left = HEADLINE_MAX - value.length;
  return (
    <label style={{ display: "block" }}>
      <span className="sr-only">Your headline, up to {HEADLINE_MAX} characters</span>
      <span style={{ display: "flex", alignItems: "center", gap: 8, height: 44, padding: "0 12px", borderRadius: 12, border: "1px solid var(--border-strong)", background: "var(--paper-soft)" }}>
        <input value={value} onChange={(e) => onChange(cleanHeadline(e.target.value))} maxLength={HEADLINE_MAX} placeholder={placeholder}
          enterKeyHint="done" autoComplete="off"
          style={{ flex: 1, minWidth: 0, border: "none", outline: "none", background: "transparent", fontFamily: "var(--font-body)", fontSize: 15, color: "var(--ink)" }} />
        <span aria-live="polite" style={{ fontFamily: "var(--font-mono)", fontSize: 11.5, color: left <= 4 ? "var(--stamp-red-ink)" : "var(--ink-mute)", flexShrink: 0 }}>{value.length}/{HEADLINE_MAX}</span>
      </span>
    </label>
  );
}

/* ── v9 PostToFeed: red button, white Scorred icon ────────────────────── */
export function PostToFeedButton({ onClick, busy }: { onClick: () => void; busy?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={busy} style={{
      width: "100%", height: 46, border: 0, borderRadius: 12, cursor: busy ? "default" : "pointer", background: "var(--stamp-red)", color: "#fff",
      fontFamily: "var(--font-body)", fontSize: 14, fontWeight: 700, whiteSpace: "nowrap", display: "flex", alignItems: "center", justifyContent: "center", gap: 8, opacity: busy ? 0.7 : 1,
    }}>
      {busy ? <Loader2 size={18} className="animate-spin" /> : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src="/brand/icon-crop-white.png" alt="" style={{ width: 18, height: 18 }} />
      )}
      Post to Scorred feed
    </button>
  );
}

/** Posts the card (no XP — founder 2026-12-17) and toasts with a way to see it. */
export function usePostCard() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const post = async (body: string, tags: string[], card: ShareCardData, done?: () => void) => {
    if (busy) return;
    setBusy(true);
    try {
      const p = await postShareCard(body, tags, card);
      fireToast("Posted to your Scorred feed", undefined, { label: "View", onClick: () => router.push(`/post/${p.id}`) });
      done?.();
    } catch (e) {
      fireToast(e instanceof Error ? e.message : "Couldn't post that — try again");
    } finally {
      setBusy(false);
    }
  };
  return { post, busy };
}

/* ── outside targets: Instagram / WhatsApp / Save image (/ More) ─────── */
const TARGETS: { id: ShareTarget; label: string; bg: string; icon: React.ReactNode; dark?: boolean }[] = [
  { id: "instagram", label: "Instagram Story", bg: "linear-gradient(135deg,#F9A13A,#E1306C 55%,#7B3FE4)", icon: <Camera size={20} /> },
  { id: "whatsapp", label: "WhatsApp", bg: "#25D366", icon: <MessageCircle size={20} /> },
  { id: "save", label: "Save image", bg: "var(--ink)", icon: <Download size={20} /> },
  { id: "more", label: "More", bg: "var(--bone-deep)", icon: <Share2 size={20} />, dark: true },
];

export function ShareTargets({ nodeRef, fileName, text, more = false, onDone }: {
  nodeRef: React.RefObject<HTMLElement | null>; fileName: string; text: string; more?: boolean; onDone?: () => void;
}) {
  const [working, setWorking] = useState<ShareTarget | null>(null);
  const go = async (t: ShareTarget) => {
    const node = nodeRef.current;
    if (!node || working) return;
    setWorking(t);
    try {
      const r = await shareCardImage(node, t, fileName, text);
      if (r === "saved") fireToast("Card saved", "Every share links back to your Scorred profile");
      else if (r === "shared") fireToast("Shared", "Every share links back to your Scorred profile");
      if (r !== "cancelled") onDone?.();
    } catch {
      fireToast("Couldn't make the image — try again");
    } finally {
      setWorking(null);
    }
  };
  const list = more ? TARGETS : TARGETS.slice(0, 3);
  return (
    <div style={{ display: "grid", gridTemplateColumns: `repeat(${list.length}, 1fr)`, gap: 8 }}>
      {list.map((t) => (
        <button key={t.id} type="button" onClick={() => go(t.id)} disabled={!!working}
          style={{ border: 0, background: "none", cursor: "pointer", display: "flex", flexDirection: "column", alignItems: "center", gap: 6, fontFamily: "var(--font-body)", fontSize: 11, fontWeight: 600, color: "var(--ink-soft)", padding: 0, whiteSpace: "nowrap" }}>
          <span style={{ width: 46, height: 46, borderRadius: 14, background: t.bg, color: t.dark ? "var(--ink)" : "#fff", display: "flex", alignItems: "center", justifyContent: "center" }}>
            {working === t.id ? <Loader2 size={20} className="animate-spin" /> : t.icon}
          </span>
          {t.label}
        </button>
      ))}
    </div>
  );
}

const lbl: React.CSSProperties = { fontSize: 11, fontWeight: 700, letterSpacing: "0.07em", textTransform: "uppercase", color: "var(--ink-faint)", margin: "16px 0 8px" };
const chip = (on: boolean): React.CSSProperties => ({
  flexShrink: 0, height: 32, whiteSpace: "nowrap", padding: "0 9px", borderRadius: 999, cursor: "pointer", fontFamily: "var(--font-body)", fontSize: 12.5, fontWeight: 600,
  border: on ? "1.5px solid var(--ink)" : "1px solid var(--border-strong)", background: on ? "var(--ink)" : "var(--paper)", color: on ? "#fff" : "var(--ink-soft)",
});
const orLine = <div style={{ textAlign: "center", fontSize: 11.5, color: "var(--ink-faint)", margin: "10px 0 8px" }}>or share outside Scorred</div>;

/* ══ Item share card sheet ═════════════════════════════════════════════ */
export interface ItemShareInput {
  id: string; title: string; meta: string; tone: string; status: string;
  /** Your own photos first, then the database photo (if any). */
  photos: { src: string; mine: boolean }[];
}

export function ItemShareSheet({ item, handle, justAdded, onClose }: { item: ItemShareInput; handle: string; justAdded?: boolean; onClose: () => void }) {
  const [styleId, setStyleId] = useState<CardStyleId>("light");
  const [fmtId, setFmtId] = useState<CardFmtId>("story");
  const [uploads, setUploads] = useState<{ url: string; file: File }[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const { post, busy } = usePostCard();
  const [uploading, setUploading] = useState(false);

  const mine = item.photos.filter((p) => p.mine).slice(0, 6);
  const db = item.photos.find((p) => !p.mine) ?? null;
  const choices = [
    ...uploads.map((u, i) => ({ key: `u${i}`, src: u.url, label: "Uploaded" })),
    ...mine.map((p, i) => ({ key: `y${i}`, src: p.src as string | null, label: `Your photo ${i + 1}` })),
    { key: "db", src: db?.src ?? null, label: "Database photo" },
  ];
  const [photoKey, setPhotoKey] = useState(mine.length ? "y0" : "db");
  const photo = choices.find((c) => c.key === photoKey) ?? choices[0];

  const heads = item.status === "preorder" ? ["Pre-ordered", "Incoming", "Secured"] : [justAdded ? "Just added" : "I own this", "In my collection", "Grail secured"];
  const [headText, setHead] = useState("");
  const head = headlineOr(headText, heads[0]);

  const card: ItemCardData = { kind: "item", style: styleId, fmt: fmtId, photo: { src: photo.src, tone: item.tone }, headline: head, title: item.title, meta: item.meta, handle, item_id: item.id };

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0];
    e.target.value = "";
    if (!picked || !isPhoto(picked)) return;
    setUploading(true);
    try {
      const f = await viewable(picked);
      setUploads((u) => [{ url: URL.createObjectURL(f), file: f }, ...u]);
      setPhotoKey("u0");
    } catch (err) {
      fireToast(err instanceof Error ? err.message : "Couldn't open that photo");
    } finally {
      setUploading(false);
    }
  };

  const postFeed = async () => {
    let src = card.photo.src;
    // A photo picked from the phone only lives in this tab — upload it so the post keeps it.
    if (photoKey.startsWith("u")) {
      const up = uploads[Number(photoKey.slice(1))];
      setUploading(true);
      try { src = await uploadImage(up.file, "posts"); } catch { setUploading(false); fireToast("Couldn't upload that photo"); return; }
      setUploading(false);
    }
    await post(`${head}: ${item.title}`, ["collection"], { ...card, photo: { ...card.photo, src } }, onClose);
  };

  return (
    <SheetShell title={justAdded ? "Show it off" : "Share card"} sub={justAdded ? "Added to your collection. Share a card?" : "Make a card for Instagram, WhatsApp and more"} onClose={onClose}
      footer={<>
        <PostToFeedButton onClick={postFeed} busy={busy || uploading} />
        {orLine}
        <ShareTargets nodeRef={cardRef} fileName={`scorred-${item.title.slice(0, 30).replace(/\W+/g, "-").toLowerCase()}`} text={item.title} more onDone={onClose} />
      </>}>
      <div style={{ background: "var(--bone)", borderRadius: 16, padding: 14, display: "flex", justifyContent: "center" }}>
        <div ref={cardRef} style={{ width: fmtId === "story" ? 190 : 240 }}><ItemCard d={card} /></div>
      </div>

      <div style={lbl}>Photo</div>
      <div style={{ display: "flex", gap: 8, overflowX: "auto", paddingBottom: 2, scrollbarWidth: "none" }}>
        <button type="button" onClick={() => fileRef.current?.click()} style={{ flexShrink: 0, width: 62, height: 62, borderRadius: 11, border: "1.5px dashed var(--border-strong)", background: "var(--paper-soft)", cursor: "pointer", color: "var(--ink-mute)", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 3, fontFamily: "var(--font-body)", fontSize: 10, fontWeight: 600 }}>
          <Camera size={18} />Upload
        </button>
        <input ref={fileRef} type="file" accept={PHOTO_ACCEPT} onChange={onFile} style={{ display: "none" }} />
        {choices.map((p) => (
          <button key={p.key} type="button" onClick={() => setPhotoKey(p.key)} title={p.label} aria-label={p.label} aria-pressed={photoKey === p.key}
            style={{ flexShrink: 0, width: 62, height: 62, padding: 0, borderRadius: 11, overflow: "hidden", cursor: "pointer", border: "none", position: "relative",
              boxShadow: photoKey === p.key ? "0 0 0 2px var(--paper), 0 0 0 4px var(--stamp-red)" : "inset 0 0 0 1px var(--border)" }}>
            <ItemThumb src={p.src} tone={item.tone} />
            {p.key === "db" && <span style={{ position: "absolute", left: 0, right: 0, bottom: 0, fontSize: 8.5, fontWeight: 700, color: "#fff", background: "rgba(0,0,0,0.45)", padding: "2px 0" }}>Database</span>}
          </button>
        ))}
      </div>

      <div style={lbl}>Your headline</div>
      <HeadlineInput value={headText} onChange={setHead} placeholder={heads[0]} />

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, paddingBottom: 10 }}>
        <div>
          <div style={lbl}>Style</div>
          <div style={{ display: "flex", gap: 8 }}>
            {CARD_STYLES.map((x) => (
              <button key={x.id} type="button" onClick={() => setStyleId(x.id)} aria-label={x.label} title={x.label} aria-pressed={styleId === x.id}
                style={{ width: 34, height: 34, borderRadius: 999, cursor: "pointer", background: x.bg, border: x.id === "light" ? "1px solid var(--border-strong)" : "none", boxShadow: styleId === x.id ? "0 0 0 2px var(--paper), 0 0 0 4px var(--ink)" : "none" }} />
            ))}
          </div>
        </div>
        <div>
          <div style={lbl}>Format</div>
          <div style={{ display: "flex", gap: 5 }}>
            {CARD_FORMATS.map((x) => <button key={x.id} type="button" onClick={() => setFmtId(x.id)} style={chip(fmtId === x.id)}>{x.label}</button>)}
          </div>
        </div>
      </div>
    </SheetShell>
  );
}

function ItemThumb({ src, tone }: { src: string | null; tone: string }) {
  return (
    <div style={{ width: "100%", height: "100%", background: tone === "bone" ? "var(--bone)" : "var(--bone-deep)" }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {src && <img src={src.startsWith("blob:") ? src : cdnImg(src, 128)} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />}
    </div>
  );
}

/* ══ "Share your collection" — Collection card | Shelf card ══════════ */
export interface CollShareItem { id: string; title: string; image: string | null; tone: string; cat: string | null }

export function CollectionShareSheet({ handle, owned, shelf, initialTab = "collection", catLabel, onClose }: {
  handle: string;
  /** Owned, in-hand-or-PO, not sold — newest first. */
  owned: CollShareItem[];
  /** The shelf's 4 (pins first, then newest). */
  shelf: CollShareItem[];
  initialTab?: "collection" | "shelf";
  catLabel: (id: string) => string;
  onClose: () => void;
}) {
  const [tab, setTab] = useState(initialTab);
  const [headText, setHead] = useState("");
  const cardRef = useRef<HTMLDivElement>(null);
  const { post, busy } = usePostCard();
  const def = tab === "collection" ? "My recent adds" : "Check out my shelf";
  const head = headlineOr(headText, def);

  const tally: Record<string, number> = {};
  owned.forEach((i) => { if (i.cat) tally[i.cat] = (tally[i.cat] ?? 0) + 1; });
  const ranked = Object.entries(tally).sort((a, b) => b[1] - a[1]);
  const split = ranked.length > 4
    ? [...ranked.slice(0, 3).map(([k, n]) => ({ label: catLabel(k), n })), { label: "Others", n: ranked.slice(3).reduce((a, [, n]) => a + n, 0) }]
    : ranked.map(([k, n]) => ({ label: catLabel(k), n }));
  const coll: CollectionCardData = { kind: "collection", tiles: owned.slice(0, 5).map((i) => ({ src: i.image, tone: i.tone })), headline: head, count: owned.length, split, handle };
  const shelfCard: ShelfCardData = { kind: "shelf", items: shelf.map(({ id, title, image, tone }) => ({ id, title, image, tone })), title: head, handle };

  const postFeed = () => tab === "collection"
    ? post(head, ["collection"], coll, onClose)
    : post(`${head}.`, ["shelf"], shelfCard, onClose);

  return (
    <SheetShell title="Share your collection" sub="Make a card for Instagram, WhatsApp and more" onClose={onClose}
      footer={<>
        <PostToFeedButton onClick={postFeed} busy={busy} />
        {orLine}
        <ShareTargets nodeRef={cardRef} fileName={`scorred-${handle}-${tab}`} text={`${head} · @${handle} on Scorred`} onDone={onClose} />
      </>}>
      <div role="tablist" style={{ display: "flex", gap: 4, padding: 4, borderRadius: 12, background: "var(--bone)", margin: "0 0 12px" }}>
        {([["collection", "Collection card"], ["shelf", "Shelf card"]] as const).map(([id, l]) => {
          const on = tab === id;
          return (
            <button key={id} type="button" role="tab" aria-selected={on} onClick={() => { setTab(id); setHead(""); }}
              style={{ flex: 1, height: 34, border: 0, borderRadius: 9, cursor: "pointer", fontFamily: "var(--font-body)", fontSize: 13, fontWeight: 700, background: on ? "var(--paper)" : "transparent", color: on ? "var(--ink)" : "var(--ink-mute)", boxShadow: on ? "0 1px 3px rgba(0,0,0,.12)" : "none" }}>
              {l}
            </button>
          );
        })}
      </div>
      <div style={{ fontSize: 12, color: "var(--ink-mute)", marginBottom: 8 }}>
        {tab === "collection" ? "Your 5 newest items, newest first." : "Your pinned items first, then your newest."}
      </div>
      <div style={{ marginBottom: 10 }}><HeadlineInput value={headText} onChange={setHead} placeholder={def} /></div>
      <div style={{ background: "var(--bone)", borderRadius: 16, padding: 14, display: "flex", justifyContent: "center", marginBottom: 10 }}>
        {tab === "collection" ? (
          <div ref={cardRef} style={{ width: 240 }}><CollectionCard d={coll} /></div>
        ) : (
          <ScaleTo w={SHELF_CARD_W} width={260}><ShelfCard ref={cardRef} d={shelfCard} /></ScaleTo>
        )}
      </div>
    </SheetShell>
  );
}

/* ══ Share your rank / Share badge — the swipeable 3-card screen (v9 RankShareView /
   BadgeShareView): carousel, card name + dots, then Post to Scorred feed and the
   outside targets pinned at the bottom. ══ */
export function CardCarousel({ cards, idx, setIdx, width = 220, nodeRef }: {
  cards: { key: string; name: string; node: React.ReactNode }[];
  idx: number; setIdx: (i: number) => void; width?: number;
  nodeRef: React.RefObject<HTMLDivElement | null>;
}) {
  const startX = useRef<number | null>(null);
  const swipe = (dx: number) => { if (Math.abs(dx) > 40) setIdx(Math.max(0, Math.min(cards.length - 1, idx + (dx < 0 ? 1 : -1)))); };
  const W = width;
  return (
    <div onPointerDown={(e) => { startX.current = e.clientX; }} onPointerUp={(e) => { if (startX.current != null) swipe(e.clientX - startX.current); startX.current = null; }}
      style={{ background: "var(--paper-soft)", padding: "18px 0 14px", overflow: "hidden", touchAction: "pan-y", userSelect: "none" }}>
      <div style={{ display: "flex", gap: 14, transition: "transform .32s cubic-bezier(.22,1,.36,1)", transform: `translateX(calc(50% - ${W / 2}px - ${idx * (W + 14)}px))` }}>
        {cards.map((c, i) => (
          <div key={c.key} ref={i === idx ? nodeRef : undefined} onClick={() => setIdx(i)}
            style={{ flex: "none", width: W, cursor: "pointer", transition: "transform .3s, opacity .3s", transform: i === idx ? "none" : "scale(.9)", opacity: i === idx ? 1 : 0.5, boxShadow: "0 14px 30px rgba(0,0,0,.14)", borderRadius: 16 }}>
            {c.node}
          </div>
        ))}
      </div>
      <div style={{ textAlign: "center", fontSize: 13, fontWeight: 700, color: "var(--ink)", marginTop: 12 }}>{cards[idx]?.name}</div>
      <div style={{ display: "flex", justifyContent: "center", gap: 6, marginTop: 7 }}>
        {cards.map((_, i) => (
          <button key={i} type="button" onClick={() => setIdx(i)} aria-label={`Card ${i + 1}`}
            style={{ width: i === idx ? 18 : 6, height: 6, borderRadius: 3, border: "none", padding: 0, cursor: "pointer", background: i === idx ? "var(--ink)" : "var(--border-strong)", transition: "width .2s" }} />
        ))}
      </div>
    </div>
  );
}

export function ShareScreenFooter({ onPost, busy, nodeRef, fileName, text }: {
  onPost: () => void; busy: boolean; nodeRef: React.RefObject<HTMLDivElement | null>; fileName: string; text: string;
}) {
  return (
    <div style={{ position: "sticky", bottom: 0, padding: "12px 16px calc(18px + env(safe-area-inset-bottom))", borderTop: "1px solid var(--border)", background: "var(--paper)" }}>
      <PostToFeedButton onClick={onPost} busy={busy} />
      {orLine}
      <ShareTargets nodeRef={nodeRef} fileName={fileName} text={text} />
    </div>
  );
}
