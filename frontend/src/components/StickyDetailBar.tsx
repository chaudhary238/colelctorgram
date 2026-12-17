"use client";

import { useEffect, useRef, useState } from "react";
import { BackButton } from "@/components/BackButton";

/**
 * design_v9 Chrome.jsx `StickyDetailBar` (UX review [1]).
 *
 * Listing, item and event pages open on a full-bleed photo with Back and the page's
 * actions floating over it. Once the photo scrolls away those controls went with it;
 * this solid bar (Back · title · actions) slides in at the top so they stay reachable.
 *
 * Web adaptation: the app scrolls inside <main>, not the window, and pages live in a
 * 680px column. The bar is a zero-height sticky anchor at the top of the column with
 * the real bar absolutely positioned inside it, so it spans the column (not the
 * viewport) and never pushes content down. Render it as the page's FIRST child.
 */
export function StickyDetailBar({
  title,
  trailing,
  fallback,
  threshold = 300,
}: {
  title: React.ReactNode;
  trailing?: React.ReactNode;
  /** BackButton's cold/deep-link destination. */
  fallback: string;
  /** Scroll distance (px) after which the bar shows — roughly the hero's height. */
  threshold?: number;
}) {
  const anchorRef = useRef<HTMLDivElement>(null);
  const show = useScrolledPast(anchorRef, threshold);

  return (
    <div ref={anchorRef} style={{ position: "sticky", top: 0, height: 0, zIndex: 30 }}>
      <div
        aria-hidden={!show}
        inert={!show}
        style={{
          position: "absolute", top: 0, left: 0, right: 0,
          paddingTop: "env(safe-area-inset-top)",
          background: "var(--paper)", borderBottom: "1px solid var(--slate-200)", boxShadow: "var(--shadow-sm)",
          transform: show ? "translateY(0)" : "translateY(-100%)", opacity: show ? 1 : 0,
          pointerEvents: show ? "auto" : "none",
          transition: "transform 200ms var(--ease-out), opacity 160ms",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 16px 10px", minHeight: 40 }}>
          <BackButton fallback={fallback} />
          <div style={{
            flex: 1, minWidth: 0, fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 16.5,
            letterSpacing: "-0.02em", color: "var(--ink)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
          }}>
            {title}
          </div>
          {trailing && <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>{trailing}</div>}
        </div>
      </div>
    </div>
  );
}

/** Solid 40px outline icon button for the bar's trailing actions (v9 IconButton). */
export const barBtn: React.CSSProperties = {
  width: 40, height: 40, borderRadius: 13, flexShrink: 0, border: "1px solid var(--border)",
  background: "transparent", color: "var(--ink)", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer",
};

/** True once the nearest scrolling ancestor of `ref` has scrolled past `y` px. */
function useScrolledPast(ref: React.RefObject<HTMLElement | null>, y: number) {
  const [past, setPast] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let scroller: HTMLElement | null = el.parentElement;
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    const target: HTMLElement | Window = scroller ?? window;
    const read = () => setPast((scroller ? scroller.scrollTop : window.scrollY) > y);
    read();
    target.addEventListener("scroll", read, { passive: true });
    return () => target.removeEventListener("scroll", read);
  }, [ref, y]);
  return past;
}
