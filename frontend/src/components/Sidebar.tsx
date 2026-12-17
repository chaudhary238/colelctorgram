"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Home, Search, ShoppingBag, Calendar, LayoutGrid,
  Bell, Plus, Settings, User, Bookmark, Shield, MessageCircle,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { SealMark, ScorredWordmark } from "@/components/ui";
import { useUnread } from "@/components/useUnread";
import { useUser } from "@/lib/auth-context";

// Desktop nav. Nav decisions apply here as well as on the mobile AppBar/BottomNav
// (mobile-only was rejected in QA 2026-08-01). design_v9 (founder 2026-12-17):
//   • Messages is its own row again, badged with the unread DM count (v9 [3] — replaces
//     the 11-01 dot-on-Activity rule). Activity's badge counts notifications only.
//   • Community left the primary nav: it is Home's second tab ("Communities", /community),
//     so Home stays lit there. Events keeps its row (now also a mobile bottom tab).
//   • Create is a PLAIN row, styled like Search (founder 2026-08-01); the coloured plus is
//     a mobile-header thing. `?type=post` opens the composer on the post types.
// badgeKey wires a live unread count (DF-38), not a hardcoded number.
type NavDef = {
  href: string;
  label: string;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
  badgeKey?: "msgs" | "notifs";
};
const NAV: NavDef[] = [
  { href: "/feed",          label: "Home",          icon: Home },
  { href: "/search",        label: "Search",        icon: Search },
  { href: "/compose?type=post", label: "Create",    icon: Plus },
  { href: "/market",        label: "Market",        icon: ShoppingBag },
  { href: "/db",            label: "Database",      icon: LayoutGrid },
  { href: "/events",        label: "Events",        icon: Calendar },
  { href: "/inbox",         label: "Messages",      icon: MessageCircle, badgeKey: "msgs" },
  { href: "/notifications", label: "Activity",      icon: Bell,          badgeKey: "notifs" },
  { href: "/saved",         label: "Stash",         icon: Bookmark },
  { href: "/profile",       label: "My Space",      icon: User },
];

function NavItem({
  href,
  label,
  icon: Icon,
  active,
  badge,
}: {
  href: string;
  label: string;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
  active?: boolean;
  badge?: number;
}) {
  return (
    <Link
      href={href}
      className={cn(
        "flex items-center gap-4 rounded-xl px-3 py-[11px] transition-colors duration-100 group",
        "text-[var(--ink)] hover:bg-[var(--bone)]",
        active && "font-semibold"
      )}
    >
      <span className="relative shrink-0">
        <Icon size={25} strokeWidth={active ? 2.4 : 1.8} />
        {badge ? (
          <span className="absolute -top-1 -right-1.5 min-w-[17px] h-[17px] px-1 rounded-full bg-[var(--stamp-red)] text-white text-[10px] font-bold font-mono flex items-center justify-center border-[1.5px] border-[var(--paper)]">
            {badge}
          </span>
        ) : null}
      </span>
      <span className="ch-nav-label text-base leading-none whitespace-nowrap">
        {label}
      </span>
    </Link>
  );
}

export function Sidebar() {
  const pathname = usePathname();
  // Live unread counts (DF-38) — replaces the old hardcoded badge:3.
  const unread = useUnread();
  const { user } = useUser();
  // Admin console rides beside Stash for staff (founder 2026-09-06 — the drawer-only
  // placement buried it two taps deep for the people who use it daily). Staff-only:
  // everyone else keeps the exact v7/v8 nav.
  const items = user?.is_admin
    ? NAV.flatMap((item) =>
        item.href === "/saved"
          ? [item, { href: "/admin", label: "Admin", icon: Shield } as NavDef]
          : [item],
      )
    : NAV;
  const badgeFor = (key: NavDef["badgeKey"]) => (key ? unread[key] : 0) || undefined;

  return (
    <nav
      className="ch-sidebar shrink-0 h-screen flex flex-col border-r border-[var(--border)] bg-[var(--paper)] py-6 px-3.5"
      style={{ width: 245 }}
    >
      {/* Wordmark */}
      <Link
        href="/feed"
        className="flex items-center gap-2.5 px-3 pt-1.5 pb-1 mb-[22px]"
      >
        <span className="ch-brand-seal">
          <SealMark size={30} />
        </span>
        <span className="ch-nav-label">
          <ScorredWordmark fontSize={20} />
        </span>
      </Link>

      <div className="flex flex-col gap-1 flex-1">
        {items.map(({ href, label, icon, badgeKey }) => {
          // Compare against the path only — Create carries a ?type= query (DV7-04).
          const path = href.split("?")[0];
          return (
            <NavItem
              key={href}
              href={href}
              label={label}
              icon={icon}
              badge={badgeFor(badgeKey)}
              // /chat/* is a Messages thread; /community is Home's Communities tab.
              active={pathname === path || (path !== "/" && pathname.startsWith(path))
                || (path === "/inbox" && pathname.startsWith("/chat/"))
                || (path === "/feed" && pathname === "/community")}
            />
          );
        })}
      </div>

      <NavItem href="/settings" label="Settings" icon={Settings} />
    </nav>
  );
}
