// Which mobile chrome shows on which route (R-04/R-05).
//
// Pushed/detail screens render their OWN top header (back + title), so the global
// MobileAppBar steps aside there to avoid a stacked double-header. The BottomNav
// only steps aside where it would collide with a fixed bottom CTA bar or a focused
// input flow — a back-header + bottom tabs is fine (the Instagram post-detail model).

// The 5 primary tab HOME screens. The global AppBar (Create/Wordmark/Search/
// Messages/Bell) is that tab chrome — it shows here and NOWHERE else. Every
// pushed/overlay screen (details, create flows, search/inbox/notifications,
// settings/stash/rewards, other people's profiles) owns its own top header, so
// the AppBar would only double it up. BottomNav still handles tab-switching there.
// v9 nav (founder 2026-12-17): bottom bar is Home · Market · Database · Events · My Space.
// /events is a tab root again (reverses DV7-02's calendar-icon placement). Community left
// the bottom bar and is Home's second top tab ("Communities"), so /community keeps the
// tab chrome too — it reads as Home (wordmark, Home tab lit).
const TAB_ROOTS = ["/feed", "/community", "/market", "/db", "/events", "/profile"];

// BottomNav hides on detail pages with a fixed bottom CTA bar (would stack) +
// focused input flows where the tabs just get in the way. It STAYS on browsing
// details (post, other profiles, community detail) — back-header + bottom tabs is
// the Instagram post-detail model.
// /collection/finish is the focused "finish your items" flow (DV8) — same rule as
// compose/add: the tabs just get in the way of a form.
// /search behaves like v8's full-screen search overlay (Overlays.jsx:434): it covers
// the bottom nav — exit is the header's Cancel button, not a tab switch (DV8 P0-1).
// /share/* (v9 Share your rank / Share badge) end in a fixed Post + share-targets bar.
const BOTTOMNAV_HIDE_PREFIX = ["/item/", "/listing/", "/db/", "/compose", "/add", "/chat/", "/onboarding", "/collection/finish", "/search", "/share/", "/tokens"];
const isEventDetail = (p: string) => /^\/events\/(?!new$)[^/]+/.test(p); // has the RSVP CTA bar

export const isTabRoot = (pathname: string): boolean => TAB_ROOTS.includes(pathname);

export function hideAppBar(pathname: string): boolean {
  return !isTabRoot(pathname);
}

export function hideBottomNav(pathname: string): boolean {
  return BOTTOMNAV_HIDE_PREFIX.some((p) => pathname.startsWith(p)) || isEventDetail(pathname);
}
