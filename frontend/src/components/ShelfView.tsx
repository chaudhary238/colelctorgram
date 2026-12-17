"use client";

/**
 * Shelf view — design_v9 ShelfView.jsx. One lit wooden shelf with 4 spots: your pins first
 * (in pin order), topped up with your newest items. Pins are public (founder 2026-12-17),
 * so visitors see the same shelf. More / bigger shelves are reserved for Premium later.
 * The CSS is v9's, verbatim (pure-CSS wood, lit back panel, framed items on acrylic stands).
 */

import { useRouter } from "next/navigation";
import { Pin } from "lucide-react";
import { ProductPhoto, EmptyNote } from "@/components/ui";
import { cdnOriginal } from "@/lib/cdn";
import { corsSrc } from "@/lib/shareCard";

const SHV_CSS = `
.shv-unit{padding:0 8px;border-radius:3px;position:relative;margin-bottom:18px;
 background:repeating-linear-gradient(90deg,rgba(0,0,0,.05) 0 1px,transparent 1px 7px),repeating-linear-gradient(90deg,rgba(255,255,255,.05) 0 2px,transparent 2px 13px),linear-gradient(90deg,#8A5E37,#A8774A 50%,#8A5E37);
 box-shadow:0 18px 34px rgba(60,35,15,.35)}
.shv-unit:before{content:"";position:absolute;left:0;right:0;top:0;height:10px;background:linear-gradient(180deg,#C08D5D,#9C6C41);border-radius:3px 3px 0 0;box-shadow:0 2px 0 rgba(0,0,0,.15)}
.shv-bay{position:relative;padding-top:10px}
.shv-back{position:relative;background:repeating-linear-gradient(90deg,rgba(255,255,255,.025) 0 1px,transparent 1px 9px),linear-gradient(180deg,#3A2718 0%,#2A1C12 100%);box-shadow:inset 0 10px 18px rgba(0,0,0,.5);overflow:hidden}
.shv-light{position:absolute;left:6%;right:6%;top:0;height:2px;background:#FFE7BF;box-shadow:0 0 14px 3px rgba(255,214,150,.85)}
.shv-glow{position:absolute;inset:0;background:radial-gradient(ellipse 75% 85% at 50% 0%,rgba(255,206,140,.34),transparent 72%);pointer-events:none}
.shv-row{position:relative;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;padding:16px 8px 0;align-items:end}
.shv-item{display:flex;flex-direction:column;align-items:center;cursor:pointer;position:relative;transition:transform .18s;background:none;border:none;padding:0}
.shv-item:active{transform:translateY(-2px) scale(1.03)}
.shv-frm{width:100%;background:linear-gradient(145deg,#2B2622,#0E0C0B);padding:3px;border-radius:2px;box-sizing:border-box;box-shadow:0 10px 14px -6px rgba(0,0,0,.7),inset 0 0 0 1px rgba(255,255,255,.08);position:relative}
.shv-frm:after{content:"";position:absolute;inset:3px;background:linear-gradient(135deg,rgba(255,255,255,.16) 0 18%,transparent 18% 100%);pointer-events:none}
.shv-stand{width:62%;height:5px;background:linear-gradient(180deg,rgba(255,240,220,.55),rgba(255,240,220,.18));box-shadow:inset 0 0 0 1px rgba(255,240,220,.35)}
.shv-pin{position:absolute;top:-5px;right:-5px;width:12px;height:12px;border-radius:6px;background:var(--stamp-red);box-shadow:0 0 0 2px #2A1C12;z-index:2}
.shv-board{height:16px;margin:0 -8px;position:relative;z-index:2;background:repeating-linear-gradient(90deg,rgba(0,0,0,.06) 0 1px,transparent 1px 8px),linear-gradient(180deg,#D2A273 0,#C8955F 5px,#A97848 100%);box-shadow:0 4px 8px rgba(0,0,0,.35)}
.shv-foot{height:16px;margin:0 -8px;background:linear-gradient(180deg,#8A5E37,#6E4A2A);border-radius:0 0 3px 3px}
`;

export interface ShelfItem {
  id: string;
  title: string;
  image: string | null;
  tone: string;
  pinned: boolean;
}

export const SHELF_SLOTS = 4;

/** Pins first (by rank), then the newest items. `items` arrive newest-first from the API. */
export function shelfItems<T extends { id: string; pin?: number | null }>(owned: T[]): T[] {
  const pins = owned.filter((i) => i.pin).sort((a, b) => (a.pin ?? 0) - (b.pin ?? 0));
  const rest = owned.filter((i) => !i.pin);
  return [...pins, ...rest].slice(0, SHELF_SLOTS);
}

/** `plain` = the share card's copy: no buttons, plain CORS <img> (no srcset / lazy) so the
 *  PNG export can inline the photos. */
export function ShelfUnit({ items, onOpen, plain }: { items: ShelfItem[]; onOpen?: (id: string) => void; plain?: boolean }) {
  const rows: ShelfItem[][] = [];
  for (let i = 0; i < items.length; i += 4) rows.push(items.slice(i, i + 4));
  return (
    <div className="shv-unit">
      <style>{SHV_CSS}</style>
      {rows.map((r, ri) => (
        <div className="shv-bay" key={ri}>
          <div className="shv-back">
            <div className="shv-glow" />
            <div className="shv-light" />
            <div className="shv-row">
              {r.map((it) => plain ? (
                <div key={it.id} className="shv-item">
                  <div className="shv-frm">
                    <ProductPhoto tone={it.tone} ratio="1/1.32" rounded={0}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {it.image && <img src={corsSrc(cdnOriginal(it.image))} alt="" crossOrigin="anonymous" onError={(e) => { e.currentTarget.style.display = "none"; }} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />}
                    </ProductPhoto>
                  </div>
                  <div className="shv-stand" />
                </div>
              ) : (
                <button key={it.id} type="button" className="shv-item" onClick={() => onOpen?.(it.id)} aria-label={it.title}>
                  <div className="shv-frm">
                    {it.pinned && <span className="shv-pin" aria-label="Pinned" />}
                    <ProductPhoto tone={it.tone} src={it.image} ratio="1/1.32" rounded={0} />
                  </div>
                  <div className="shv-stand" />
                </button>
              ))}
            </div>
          </div>
          <div className="shv-board" />
        </div>
      ))}
      <div className="shv-foot" />
    </div>
  );
}

export function ShelfView({ items, isOwn }: { items: ShelfItem[]; isOwn: boolean }) {
  const router = useRouter();
  if (!items.length) return <EmptyNote>Nothing on the shelf yet.</EmptyNote>;
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, margin: "2px 2px 8px" }}>
        <span style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 15 }}>{isOwn ? "My shelf" : "Shelf"}</span>
      </div>
      <ShelfUnit items={items} onOpen={(id) => router.push(`/item/${id}`)} />
      {isOwn && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 6, margin: "-6px 12px 0", fontSize: 11.5, color: "var(--ink-faint)", textAlign: "center" }}>
          <Pin size={12} style={{ color: "var(--stamp-red-ink)", flexShrink: 0 }} />
          To change your shelf, long-press an item in Grid view and pin it.
        </div>
      )}
    </div>
  );
}
