"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { fireToast } from "@/components/gamification";
import { haptic } from "@/lib/haptics";
import { isTabRoot } from "@/lib/mobileChrome";
import { canPullRefresh, runPullRefresh } from "@/lib/pullRefresh";

const TRIGGER = 64;  // how far the spinner must come down to refresh on release
const MAX = 92;
const REST = 56;     // where it waits while refreshing
const MIN_SPIN_MS = 500;

/**
 * Pull down to refresh on the tab screens (touch only). Pages say what to reload with
 * usePullRefresh. The spinner slides out from under the app bar over the page; the page
 * itself doesn't move, because a transform would break its fixed and sticky parts.
 */
export function PullToRefresh() {
  const pathname = usePathname();
  const ref = useRef<HTMLDivElement>(null);
  const enabled = isTabRoot(pathname);

  useEffect(() => {
    const el = ref.current;
    const main = el?.closest("main");
    if (!enabled || !el || !main) return;
    // Turns off the browser's own pull to refresh here (globals.css); other screens keep it.
    document.documentElement.classList.add("ch-ptr");

    let start: { x: number; y: number } | null = null;
    let pulling = false;
    let refreshing = false;
    let dist = 0;
    let alive = true;

    const place = (d: number, animate: boolean) => {
      dist = d;
      el.style.transition = animate ? "transform 220ms var(--ease-out), opacity 220ms" : "none";
      el.style.transform = `translate(-50%, ${d}px)`;
      el.style.opacity = String(Math.min(1, d / 40));
      if (!refreshing) el.style.setProperty("--turn", `${d * 4}deg`);
    };

    const onStart = (e: TouchEvent) => {
      start = null;
      if (refreshing || e.touches.length !== 1 || main.scrollTop > 0 || window.scrollY > 0 || !canPullRefresh()) return;
      // Not from inside a sheet, a fixed bar, or an inner list that can still scroll up.
      for (let n = e.target as Element | null; n && n !== main; n = n.parentElement) {
        if (n.scrollTop > 0 || getComputedStyle(n).position === "fixed") return;
      }
      start = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    };
    const onMove = (e: TouchEvent) => {
      if (!start) return;
      const dx = e.touches[0].clientX - start.x, dy = e.touches[0].clientY - start.y;
      if (!pulling) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        // First clear direction decides: scrolling down or swiping sideways isn't ours.
        if (e.touches.length !== 1 || dy <= 0 || Math.abs(dx) > dy || main.scrollTop > 0) { start = null; return; }
        pulling = true;
      }
      if (e.cancelable) e.preventDefault();
      place(Math.max(0, Math.min(MAX, dy * 0.5)), false);
    };
    const onEnd = async (e: TouchEvent) => {
      if (!pulling) { start = null; return; }
      start = null;
      pulling = false;
      if (e.type === "touchcancel" || dist < TRIGGER) { place(0, true); return; }
      haptic();
      refreshing = true;
      el.toggleAttribute("data-on", true);
      place(REST, true);
      try {
        await Promise.all([runPullRefresh(), new Promise((r) => setTimeout(r, MIN_SPIN_MS))]);
      } catch {
        if (alive) fireToast("Couldn't refresh. Check your connection.");
      }
      refreshing = false;
      el.toggleAttribute("data-on", false);
      place(0, true);
    };

    // The blocking touchmove listener is attached only at the very top, so it can never
    // slow down scrolling further down the page.
    let armed = false;
    const arm = () => {
      const top = main.scrollTop <= 0;
      if (top === armed) return;
      armed = top;
      if (top) main.addEventListener("touchmove", onMove, { passive: false });
      else main.removeEventListener("touchmove", onMove);
    };
    arm();
    main.addEventListener("scroll", arm, { passive: true });
    main.addEventListener("touchstart", onStart, { passive: true });
    main.addEventListener("touchend", onEnd);
    main.addEventListener("touchcancel", onEnd);
    return () => {
      alive = false;
      document.documentElement.classList.remove("ch-ptr");
      main.removeEventListener("touchmove", onMove);
      main.removeEventListener("scroll", arm);
      main.removeEventListener("touchstart", onStart);
      main.removeEventListener("touchend", onEnd);
      main.removeEventListener("touchcancel", onEnd);
      place(0, false);
      el.removeAttribute("data-on");
    };
  }, [enabled, pathname]);

  return <div ref={ref} className="ch-ptr-spinner" aria-hidden="true"><span className="ch-spinner" /></div>;
}
