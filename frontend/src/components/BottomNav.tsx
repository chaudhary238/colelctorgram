"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Home, ShoppingBag, LayoutGrid, Calendar, User } from "lucide-react";
import { hideBottomNav } from "@/lib/mobileChrome";

/**
 * Mobile bottom tab bar — design_v9 Chrome.jsx BottomNav.
 * The 5 tabs EXACTLY: Home · Market · Database · Events · My Space (founder 2026-12-17,
 * reverses DV7-02). Community lives in Home → "Communities" (the /community route),
 * so Home stays lit there. Create, Search, Messages and Activity live in the
 * MobileAppBar; Stash + Settings behind My Space's `≡` (AccountDrawer).
 * v9 [9]: labels 11px medium, darker grey (slate-600); inactive icons slate-500.
 * Active Home renders the white seal in a red pill. Shown only below `lg`; desktop
 * keeps the Sidebar. Safe-area-inset-bottom pad for the home indicator (R-04).
 */
type Tab = {
  href: string;
  label: string;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number; color?: string }>;
};
const TABS: Tab[] = [
  { href: "/feed", label: "Home", icon: Home },
  { href: "/market", label: "Market", icon: ShoppingBag },
  { href: "/db", label: "Database", icon: LayoutGrid },
  { href: "/events", label: "Events", icon: Calendar },
  { href: "/profile", label: "My Space", icon: User },
];

export function BottomNav() {
  const pathname = usePathname();
  if (hideBottomNav(pathname)) return null;
  return (
    <nav
      data-main-nav
      className="lg:hidden fixed bottom-0 left-0 right-0 z-20 bg-[var(--paper)]"
      style={{
        boxShadow: "0 -1px 0 var(--slate-200), 0 -8px 32px rgba(0,0,0,0.07)",
        paddingBottom: "env(safe-area-inset-bottom)",
      }}
    >
      <div className="flex items-stretch px-1 pt-2 pb-0.5">
        {TABS.map(({ href, label, icon: Icon }) => {
          const isHome = href === "/feed";
          // Home → Communities is /community: still the Home tab.
          const active = pathname === href || pathname.startsWith(href + "/") || (isHome && pathname === "/community");
          return (
            <Link
              key={href}
              href={href}
              aria-label={label}
              aria-current={active ? "page" : undefined}
              className="flex-1 flex flex-col items-center gap-[3px] px-0.5 pt-1 pb-0.5"
            >
              <span
                className="flex items-center justify-center h-8 rounded-2xl"
                style={{
                  width: active ? 56 : 44,
                  background: active ? "var(--stamp-red)" : "transparent",
                  boxShadow: active ? "0 2px 12px rgba(255,36,66,0.3)" : "none",
                  transition: "all 220ms var(--ease-out)",
                }}
              >
                {active && isHome ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src="/brand/icon-crop-white.png" width={21} height={21} alt="" style={{ objectFit: "contain", display: "block" }} />
                ) : (
                  <Icon size={20} strokeWidth={active ? 2.3 : 1.7} color={active ? "#fff" : "var(--slate-500)"} />
                )}
              </span>
              <span
                className="text-[11px] leading-none"
                style={{
                  fontWeight: active ? 700 : 500,
                  color: active ? "var(--stamp-red-ink)" : "var(--slate-600)",
                  letterSpacing: active ? "-0.01em" : "0.01em",
                  transition: "color 200ms",
                }}
              >
                {label}
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
