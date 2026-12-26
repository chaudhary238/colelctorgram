/**
 * What the app is navigating to right now. One place feeds two things:
 *
 *  - **Busy**: from the tap until the next screen is on, `<html data-busy>` shows the
 *    loader and dims the tapped card (globals.css), and other taps are ignored.
 *  - **Slides** between screens on phones: push slides in, back slides out.
 *
 * Next calls `onRouterTransitionStart` (src/instrumentation-client.ts) for every Link,
 * router.push/replace and back/forward, so no page has to opt in. Plain DOM and module
 * state on purpose: that hook runs inside React's transition, where a setState would
 * only show up once the navigation had already finished.
 */

import { isTabRoot } from "@/lib/mobileChrome";

type NavType = "push" | "replace" | "traverse";
export type Slide = "none" | "screen-push" | "screen-pop";

const GIVE_UP_MS = 12_000; // a navigation that never lands must not lock the screen

let shellMounted = false;
let committedPath = "";
let pushing = false;
let onLanded: (() => void) | null = null;
let navigating = false;
let actions = 0; // busyWhile() calls in flight
let giveUp: ReturnType<typeof setTimeout> | undefined;
let lastTap: Element | null = null;
let dimmed: Element | null = null;

const isBusy = () => navigating || actions > 0;

function paint() {
  const busy = isBusy();
  document.documentElement.toggleAttribute("data-busy", busy);
  if (busy && !dimmed && lastTap?.isConnected) {
    dimmed = lastTap;
    dimmed.setAttribute("data-tapped", "");
  } else if (!busy) {
    dimmed?.removeAttribute("data-tapped");
    dimmed = lastTap = null;
  }
}

function endNavigation() {
  clearTimeout(giveUp);
  navigating = false;
  paint();
}

/** Called by Next at the start of every navigation. */
export function navigationStarted(url: string, type: NavType) {
  if (!shellMounted) return;
  const to = new URL(url, location.href);
  if (to.origin !== location.origin) return;
  if (to.pathname === committedPath) { pushing = false; endNavigation(); return; } // tab or filter in the URL
  pushing = type === "push";
  navigating = true;
  clearTimeout(giveUp);
  giveUp = setTimeout(endNavigation, GIVE_UP_MS);
  paint();
}

/** The new screen is on. Runs before it is painted. */
export function navigationLanded(path: string) {
  committedPath = path;
  historyIndex = currentIndex();
  endNavigation();
  onLanded?.();
}

export function setShellMounted(on: boolean) {
  shellMounted = on;
  if (!on) endNavigation();
}

/** Same loader for a tap that asks the server something first and then navigates
 *  (e.g. "Message" creates the chat, then opens it). */
export async function busyWhile<T>(work: Promise<T>): Promise<T> {
  actions++;
  paint();
  try {
    return await work;
  } finally {
    actions--;
    paint();
  }
}

/* ── Slides ──────────────────────────────────────────────────── */

/** Phones only, and never with reduced motion or on browsers without view transitions. */
const canSlide = () =>
  typeof document !== "undefined" && "startViewTransition" in document
  && matchMedia("(max-width: 1023.98px)").matches
  && !matchMedia("(prefers-reduced-motion: reduce)").matches;

/** For ScreenTransition: does opening `to` slide in? Not for tab switches or redirects. */
export function pushSlide(to: string): Slide {
  return pushing && !isTabRoot(to) && canSlide() ? "screen-push" : "none";
}

let historyIndex = -1;
const currentIndex = () =>
  (window as unknown as { navigation?: { currentEntry?: { index: number } } }).navigation?.currentEntry?.index ?? -1;

/** Browsers without the Navigation API can't tell forward from back; back is far more common. */
function traverseSlide(from: string, to: string): Slide {
  if (from === to || !canSlide()) return "none";
  const forward = historyIndex >= 0 && currentIndex() > historyIndex;
  return isTabRoot(forward ? to : from) ? "none" : forward ? "screen-push" : "screen-pop";
}

/**
 * Back and forward. Next applies these outside React transitions, so <ViewTransition>
 * never sees them; they go through the browser's own API instead. The browser has to
 * photograph the old screen first, so the event is held and handed to Next again from
 * inside the transition. The screen is frozen until the previous page is back, which is
 * quick because Next keeps it in memory; past HOLD_MS it swaps without a slide.
 */
const HOLD_MS = 400;
let held: PopStateEvent | null = null;
let replaying = false;
let slideNo = 0;

function onPopState(e: PopStateEvent) {
  if (replaying) return;
  if (held) { // a second back before the first was handed over: the newest one wins
    e.stopImmediatePropagation();
    held = e;
    return;
  }
  // The phone's own back swipe has already animated this one.
  const fromSwipe = (e as PopStateEvent & { hasUAVisualTransition?: boolean }).hasUAVisualTransition;
  const main = document.querySelector("main");
  if (!shellMounted || !e.state?.__NA || fromSwipe || !main) return;
  const slide = traverseSlide(committedPath, location.pathname);
  if (slide === "none") return;

  e.stopImmediatePropagation();
  held = e;
  const no = ++slideNo;
  const root = document.documentElement;
  main.style.setProperty("view-transition-name", "screen");
  main.style.setProperty("view-transition-class", slide);
  root.style.setProperty("view-transition-name", "none");
  const transition = document.startViewTransition(async () => {
    const landed = new Promise<boolean>((resolve) => {
      onLanded = () => resolve(true);
      setTimeout(() => resolve(false), HOLD_MS);
    });
    const { state } = held!;
    held = null;
    replaying = true;
    try { window.dispatchEvent(new PopStateEvent("popstate", { state })); }
    finally { replaying = false; }
    const ok = await landed;
    onLanded = null;
    if (!ok) transition.skipTransition();
  });
  transition.ready.catch(() => {}); // skipped: the screen still changed, just without a slide
  transition.finished.catch(() => {}).then(() => {
    if (no !== slideNo) return; // a newer slide owns the names now
    main.style.removeProperty("view-transition-name");
    main.style.removeProperty("view-transition-class");
    root.style.removeProperty("view-transition-name");
  });
}

/* ── Taps ────────────────────────────────────────────────────── */

function onClick(e: MouseEvent) {
  const el = e.target instanceof Element ? e.target : null;
  if (!isBusy()) {
    lastTap = el?.closest("a, button, [role=link], [role=button]") ?? null;
    return;
  }
  // The main navigation stays live, so a slow screen can always be left.
  if (el?.closest("[data-main-nav]")) return;
  e.preventDefault();
  e.stopPropagation();
}

export function installNavListeners() {
  window.addEventListener("popstate", onPopState, true);
  window.addEventListener("click", onClick, true);
}
