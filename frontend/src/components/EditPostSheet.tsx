"use client";

// Edit post (founder QA 2026-12-21) — the owner fixes a post after publishing: title,
// text, photos (add a missed one, drop a wrong one) and the tagged database item.
// Type and poll options stay locked; a review keeps a tag and at least one photo; a
// share-card post only changes its caption. The server stamps edited_at, which shows
// as "Edited" next to the post's time.

import { useRef, useState } from "react";
import { Camera, X } from "lucide-react";
import { api } from "@/lib/api";
import { uploadImage, PHOTO_ACCEPT, isPhoto } from "@/lib/image";
import { cdnImg } from "@/lib/cdn";
import { fireToast } from "@/components/gamification";
import { SheetShell } from "@/components/ShareSheets";
import { ItemTagPicker, TaggedItemCard, type CatalogueHit } from "@/components/ItemTagPicker";
import type { ApiPost } from "@/components/cards";

const BODY_MAX = 600;
const TITLE_MAX = 120;
const MAX_PHOTOS = 6;

/** The fields an edit can change, as the card stores them. */
export type PostEdits = Pick<ApiPost, "title" | "body" | "images" | "ref_sku" | "ref_sku_title" | "ref_sku_brand" | "edited_at" | "ref">;

function currentTag(post: ApiPost): CatalogueHit | null {
  const sku = post.ref_sku ?? (post.ref?.kind === "catalogue" ? post.ref.sku : null);
  const title = post.ref_sku_title ?? (post.ref?.kind === "catalogue" ? post.ref.title : null);
  if (!sku || !title) return null;
  const brand = post.ref_sku_brand ?? (post.ref as { brand?: string } | null | undefined)?.brand ?? "";
  return { sku, title, brand };
}

export function EditPostSheet({ post, onClose, onSaved }: {
  post: ApiPost;
  onClose: () => void;
  onSaved: (edits: PostEdits) => void;
}) {
  const cardOnly = !!post.share_card;
  const isReview = post.type === "review";
  const photoNeeded = post.type === "review" || post.type === "iso";
  const canTag = !cardOnly && post.type !== "poll";
  const canPhoto = !cardOnly && post.type !== "poll";

  const [title, setTitle] = useState(post.title ?? "");
  const [body, setBody] = useState(post.body ?? "");
  const [images, setImages] = useState<string[]>(post.images ?? []);
  const [tag, setTag] = useState<CatalogueHit | null>(currentTag(post));
  const [picking, setPicking] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const before = currentTag(post)?.sku ?? null;
  const changes: Record<string, unknown> = {};
  if (title.trim() !== (post.title ?? "").trim()) changes.title = title.trim() || null;
  if (body !== (post.body ?? "")) changes.body = body;
  if (canPhoto && JSON.stringify(images) !== JSON.stringify(post.images ?? [])) changes.images = images;
  if (canTag && (tag?.sku ?? null) !== before) changes.ref_sku = tag?.sku ?? null;

  const blocker =
    isReview && !tag ? "A review must stay tagged to a database item." :
    photoNeeded && canPhoto && images.length === 0 ? `A ${isReview ? "review" : "wanted post"} needs at least one photo.` :
    !title.trim() && !body.trim() && images.length === 0 && !cardOnly ? "Add some text or a photo." :
    null;

  async function addPhoto(file: File) {
    if (!isPhoto(file) || images.length >= MAX_PHOTOS) return;
    setUploading(true); setError(null);
    try {
      const url = await uploadImage(file, "posts");
      setImages((prev) => (prev.length < MAX_PHOTOS ? [...prev, url] : prev));
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Upload failed";
      setError(/failed to fetch/i.test(msg) ? "Upload failed. Check your connection and try again." : msg);
    } finally {
      setUploading(false);
    }
  }

  async function save() {
    if (blocker || saving) return;
    if (Object.keys(changes).length === 0) { onClose(); return; }
    setSaving(true); setError(null);
    try {
      const res = await api.patch<{ edited_at?: string }>(`/posts/${post.id}`, changes);
      onSaved({
        title: title.trim() || undefined,
        body,
        images: canPhoto ? images : post.images,
        ref_sku: tag?.sku ?? null,
        ref_sku_title: tag?.title ?? null,
        ref_sku_brand: tag?.brand ?? null,
        ref: tag ? { kind: "catalogue", id: tag.sku, sku: tag.sku, title: tag.title } : (post.ref?.kind === "catalogue" ? null : post.ref),
        edited_at: res?.edited_at ?? new Date().toISOString(),
      });
      fireToast("Post updated");
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save. Try again.");
    } finally {
      setSaving(false);
    }
  }

  const lbl: React.CSSProperties = { fontSize: 11, fontWeight: 700, letterSpacing: "0.07em", textTransform: "uppercase", color: "var(--ink-faint)", margin: "14px 0 6px" };
  const field: React.CSSProperties = { width: "100%", border: "1px solid var(--border-strong)", borderRadius: 12, background: "var(--paper-soft)", padding: "10px 12px", fontFamily: "var(--font-body)", fontSize: 14.5, color: "var(--ink)", outline: "none" };

  return (
    <SheetShell
      title="Edit post"
      sub={cardOnly ? "You can change the caption. The card stays as posted." : "Fix the text, photos or tagged item."}
      onClose={onClose}
      footer={
        <>
          {(error || blocker) && (
            <div role="alert" style={{ fontSize: 12.5, color: "var(--stamp-red-ink)", marginBottom: 8 }}>{error || blocker}</div>
          )}
          <button type="button" onClick={save} disabled={!!blocker || saving || uploading}
            style={{ width: "100%", height: 48, borderRadius: 12, border: "none", background: "var(--stamp-red)", color: "#fff", fontFamily: "var(--font-body)", fontWeight: 700, fontSize: 15, cursor: blocker || saving || uploading ? "default" : "pointer", opacity: blocker || saving || uploading ? 0.6 : 1 }}>
            {saving ? "Saving…" : "Save changes"}
          </button>
        </>
      }
    >
      {!cardOnly && (
        <>
          <div style={{ ...lbl, marginTop: 0 }}>Title</div>
          <input value={title} onChange={(e) => setTitle(e.target.value.slice(0, TITLE_MAX))} placeholder="Optional" aria-label="Title" style={field} />
        </>
      )}

      <div style={{ ...lbl, ...(cardOnly ? { marginTop: 0 } : {}) }}>{cardOnly ? "Caption" : "Text"}</div>
      <textarea value={body} onChange={(e) => setBody(e.target.value.slice(0, BODY_MAX))} rows={5} aria-label={cardOnly ? "Caption" : "Text"}
        style={{ ...field, resize: "vertical", lineHeight: 1.5 }} />
      <div style={{ textAlign: "right", fontSize: 11, fontFamily: "var(--font-mono)", color: "var(--ink-ghost)", marginTop: 3 }}>{body.length}/{BODY_MAX}</div>

      {canPhoto && (
        <>
          <div style={lbl}>Photos ({images.length}/{MAX_PHOTOS})</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8 }}>
            {images.map((src, i) => (
              <div key={src + i} style={{ position: "relative", aspectRatio: "1 / 1", borderRadius: 10, overflow: "hidden", background: "var(--bone)" }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={cdnImg(src, 320)} alt={`Photo ${i + 1}`} style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                <button type="button" onClick={() => setImages((xs) => xs.filter((_, j) => j !== i))} aria-label={`Remove photo ${i + 1}`}
                  style={{ position: "absolute", top: 5, right: 5, width: 26, height: 26, borderRadius: 999, border: "none", background: "rgba(20,17,15,0.7)", color: "#fff", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <X size={14} />
                </button>
              </div>
            ))}
            {images.length < MAX_PHOTOS && (
              <button type="button" onClick={() => fileRef.current?.click()} disabled={uploading}
                style={{ aspectRatio: "1 / 1", borderRadius: 10, border: "1.5px dashed var(--border-strong)", background: "var(--paper-soft)", color: "var(--ink-mute)", cursor: uploading ? "wait" : "pointer", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 4, fontFamily: "var(--font-body)", fontSize: 12, fontWeight: 600 }}>
                <Camera size={18} />{uploading ? "Uploading…" : "Add photo"}
              </button>
            )}
          </div>
          <input ref={fileRef} type="file" accept={PHOTO_ACCEPT} hidden
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) addPhoto(f); }} />
        </>
      )}

      {canTag && (
        <>
          <div style={lbl}>Tagged item</div>
          {tag ? (
            <>
              <TaggedItemCard item={tag} onRemove={() => { setTag(null); setPicking(true); }} />
              {isReview && <div style={{ fontSize: 11.5, color: "var(--ink-faint)", marginTop: 6 }}>Reviews must stay tagged. Remove it to pick a different item.</div>}
            </>
          ) : picking ? (
            <ItemTagPicker onPick={(h) => { setTag(h); setPicking(false); }} addNewHref={null} />
          ) : (
            <button type="button" onClick={() => setPicking(true)}
              style={{ height: 38, padding: "0 14px", borderRadius: 10, border: "1px solid var(--border-strong)", background: "var(--paper-soft)", color: "var(--ink)", cursor: "pointer", fontFamily: "var(--font-body)", fontWeight: 600, fontSize: 13 }}>
              Tag an item
            </button>
          )}
        </>
      )}
      <div style={{ height: 12 }} />
    </SheetShell>
  );
}
