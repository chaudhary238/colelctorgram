"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Search, Bell, MessageCircle, Plus } from "lucide-react";
import { ScorredWordmark } from "@/components/ui";
import { useUnread } from "@/components/useUnread";
import { hideAppBar } from "@/lib/mobileChrome";

/**
 * Mobile top chrome — design_v9 Chrome.jsx AppBar.
 *
 * Order: [create·red] [search] — wordmark/title — [messages•N] [activity•N]
 *
 *  - **Create is the only coloured control** — a filled stamp-red plus. EVERY tab root
 *    carries one, each with its own verb (CREATE_ACTIONS). v9 [12] adds Events → List an
 *    event (the separate "List an event" button beside the Events search is gone).
 *  - **Centre is wordmark OR title.** Home (/feed and its Communities tab, /community)
 *    shows the wordmark; Market / Database / Events / My Space name themselves.
 *    v9 [6]: below 360px the title drops 24→20 and the wordmark 22→18 so neither truncates.
 *  - **Messages has its own icon** (v9 [3], founder 2026-12-17 — replaces the 11-01
 *    dot-on-the-bell rule and My Space's Messages button). Its badge is the unread DM
 *    count; it opens /inbox. The bell is Activity only, its badge = unread notifications.
 *  - The calendar icon is gone: Events is a bottom-bar tab again.
 *
 * Shown only below `lg`; desktop keeps the 245px Sidebar (WEB_UI_GUIDELINES §2). Sticky,
 * --paper, with a safe-area-inset-top pad for notch/standalone (R-04).
 */

// The tab roots that name themselves. Home (/feed, /community) shows the wordmark instead.
const TAB_TITLES: Record<string, string> = {
  "/market": "Market",
  "/db": "Database",
  "/events": "Events",
  "/profile": "My Space",
};

// The leading red plus — same button, a different verb per tab root. Home's
// Communities tab keeps Home's verb (v9 FeedView: one AppBar for both tabs; the hub has
// its own in-row Create).
const CREATE_ACTIONS: Record<string, { href: string; label: string }> = {
  "/feed": { href: "/compose?type=post", label: "Create post" },
  "/community": { href: "/compose?type=post", label: "Create post" },
  "/market": { href: "/add/catalogue", label: "Create listing" },
  "/db": { href: "/add/database", label: "Add item" },
  "/events": { href: "/events/new", label: "List an event" },
  "/profile": { href: "/db", label: "Add item" },
};

function IconBtn({
  href,
  label,
  icon: Icon,
  badge,
}: {
  href: string;
  label: string;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
  badge?: number;
}) {
  // v8 IconButton.jsx — 40px square, radius 13, 1px --border outline, red
  // focus-visible ring; badge sits at -3/-3 with a 1.5px paper ring.
  return (
    <Link
      href={href}
      aria-label={badge ? `${label}, ${badge} unread` : label}
      className="relative flex items-center justify-center w-10 h-10 text-[var(--ink)] active:bg-[var(--bone)] outline-none focus-visible:shadow-[0_0_0_3px_rgba(255,36,66,0.30)]"
      style={{ borderRadius: 13, border: "1px solid var(--border)" }}
    >
      <Icon size={20} strokeWidth={1.9} />
      {badge ? (
        <span
          className="absolute min-w-[16px] h-[16px] px-1 rounded-full bg-[var(--stamp-red)] text-white text-[10px] font-bold font-mono flex items-center justify-center border-[1.5px] border-[var(--paper)]"
          style={{ top: -3, right: -3 }}
        >
          {badge}
        </span>
      ) : null}
    </Link>
  );
}

export function MobileAppBar() {
  const pathname = usePathname();
  const unread = useUnread();
  if (hideAppBar(pathname)) return null;
  const title = TAB_TITLES[pathname];
  const isHome = !title;
  const create = CREATE_ACTIONS[pathname];

  return (
    <header
      className="lg:hidden sticky top-0 z-20 bg-[var(--paper)] border-b border-[var(--border)]"
      style={{ paddingTop: "env(safe-area-inset-top)", boxShadow: "var(--shadow-sm)" }}
    >
      <div className="flex items-center gap-1.5 max-[359px]:gap-1 px-3 max-[359px]:px-2" style={{ minHeight: 52 }}>
        {/* Create + Search — top left. Every tab root carries its own create verb (v8 Sep-20). */}
        {create && (
          <Link
            href={create.href}
            aria-label={create.label}
            className="flex items-center justify-center shrink-0 text-white outline-none shadow-[0_2px_8px_rgba(199,42,42,0.28)] focus-visible:shadow-[0_0_0_3px_rgba(255,36,66,0.30)]"
            style={{ width: 40, height: 40, borderRadius: 12, border: "none", background: "var(--stamp-red)" }}
          >
            <Plus size={20} strokeWidth={2.4} />
          </Link>
        )}
        <IconBtn href="/search" label="Search" icon={Search} />

        {/* Wordmark (Home) or screen title — centred, ellipsised */}
        <div className="flex-1 flex items-center justify-center min-w-0 overflow-hidden">
          {/* v8 Chrome.jsx AppBar — wordmark 22, title 24/800 */}
          {isHome ? (
            <Link href="/feed" className="flex items-center min-w-0" aria-label="Home">
              <span className="max-[359px]:hidden"><ScorredWordmark fontSize={22} /></span>
              <span className="hidden max-[359px]:block"><ScorredWordmark fontSize={18} /></span>
            </Link>
          ) : (
            <h1
              className="truncate text-[24px] max-[359px]:text-[20px]"
              style={{ fontFamily: "var(--font-display)", fontWeight: 800, letterSpacing: "-0.03em", color: "var(--ink)", margin: 0 }}
            >
              {title}
            </h1>
          )}
        </div>

        {/* Messages + Activity — top right, on every tab root (v9 [3]). */}
        <IconBtn href="/inbox" label="Messages" icon={MessageCircle} badge={unread.msgs || undefined} />
        <IconBtn href="/notifications" label="Activity" icon={Bell} badge={unread.notifs || undefined} />
      </div>
    </header>
  );
}
