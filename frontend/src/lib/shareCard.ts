/**
 * v9 share cards — the shared plumbing (founder 2026-12-17):
 *  - every card prints the CURRENT site host + "/@handle" (beta.scorred.com now,
 *    app.scorred.com at launch); proxy.ts sends /@handle to the profile;
 *  - "Post to Scorred feed" posts at once, with the card as a snapshot and NO XP;
 *  - outside sharing renders the card node to a PNG (html-to-image) and hands it to the
 *    phone's share sheet (Instagram / WhatsApp / More) or downloads it (Save image).
 */
import { toBlob } from "html-to-image";
import { api } from "@/lib/api";

/** "beta.scorred.com/@handle" — host of the page the card is made on. */
export function cardLink(handle: string): string {
  const host = typeof window !== "undefined" ? window.location.host : "scorred.com";
  return `${host.replace(/^www\./, "")}/@${handle}`;
}

/** Card photos load with crossOrigin so the PNG export can read them. The same photo is
 *  usually already in the browser cache from a plain <img> (no CORS headers stored), which
 *  would make the CORS load fail — so card photos get their own URL. Pass the ORIGINAL
 *  file (cdnOriginal): resized copies don't carry CORS headers. */
export function corsSrc(url: string): string {
  if (!/^https?:/.test(url)) return url; // blob: / data: from an upload
  // Cloudflare caches ONE copy per URL (it ignores Vary: Origin), so the cached CORS
  // header names whichever site asked first. Keying the URL by our host keeps beta and
  // app.scorred.com from being served each other's copy.
  const host = typeof window !== "undefined" ? window.location.host : "app";
  return `${url}${url.includes("?") ? "&" : "?"}scard=${encodeURIComponent(host)}`;
}

/** 24-character typed headline (v9 HeadlineInput): tabs/newlines → space, no doubles. */
export const HEADLINE_MAX = 24;
export const cleanHeadline = (s: string) => s.replace(/[\t\r\n]+/g, " ").replace(/ {2,}/g, " ").slice(0, HEADLINE_MAX);
export const headlineOr = (s: string, fallback: string) => (s.trim() ? s.trim() : fallback);

/** Render a card element to a PNG at a fixed export width (crisp on phones). */
export async function cardToBlob(node: HTMLElement, exportWidth = 1080): Promise<Blob> {
  // Fixed-width cards (the 370px shelf) say their width: a zoomed preview misreports offsetWidth.
  const w = Number(node.dataset.cardWidth) || node.offsetWidth;
  const ratio = exportWidth / Math.max(1, w);
  // A photo whose host refuses CORS can't be inlined — draw it as the blank tone, not fail.
  const blob = await toBlob(node, { pixelRatio: ratio, cacheBust: true, imagePlaceholder: BLANK_PX });
  if (!blob) throw new Error("Couldn't make the image");
  return blob;
}

const BLANK_PX = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

export type ShareTarget = "instagram" | "whatsapp" | "save" | "more";

/** Save downloads; the rest use the native share sheet with the image attached
 *  (Instagram / WhatsApp are picked there — the web can't open them directly). */
export async function shareCardImage(node: HTMLElement, target: ShareTarget, fileName: string, text?: string): Promise<"saved" | "shared" | "cancelled"> {
  const blob = await cardToBlob(node);
  const file = new File([blob], `${fileName}.png`, { type: "image/png" });
  if (target !== "save" && typeof navigator !== "undefined" && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], text });
      return "shared";
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return "cancelled";
      throw e;
    }
  }
  // Desktop / no file sharing: download the PNG.
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = `${fileName}.png`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return "saved";
}

export interface ShareCardSnapshot { kind: "item" | "collection" | "shelf" | "rank" | "badge"; [k: string]: unknown }

/** v9 postAchievement: posts the card straight to your feed (no composer, no XP). */
export async function postShareCard(body: string, tags: string[], card: ShareCardSnapshot | { kind: string }, categories: string[] = ["general"]) {
  return api.post<{ id: string }>("/posts", {
    type: "showcase", body, images: [], tags: tags.map((t) => (t.startsWith("#") ? t : `#${t}`)), categories, share_card: card,
  });
}
