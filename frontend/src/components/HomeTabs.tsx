"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

/**
 * Home's top tabs — design_v9 FeedView.jsx TABS: For You · Communities.
 * v9 (founder 2026-12-17) moved Community out of the bottom bar into Home, so the
 * community hub is Home's second tab. Both are real routes (/feed, /community) so
 * back/forward and deep links keep working; the segmented look matches v9's
 * slate-100 track with a raised paper pill for the active tab.
 */
const TABS = [
  { href: "/feed", label: "For You" },
  { href: "/community", label: "Communities" },
] as const;

export function HomeTabs({ className }: { className?: string }) {
  const pathname = usePathname();
  return (
    <div role="tablist" aria-label="Home" className={cn("flex gap-1 bg-[var(--slate-100)] rounded-[14px] p-1", className)}>
      {TABS.map((t) => {
        const on = pathname === t.href;
        return (
          <Link
            key={t.href}
            href={t.href}
            role="tab"
            aria-selected={on}
            scroll={false}
            className={cn(
              "flex-1 flex items-center justify-center rounded-[10px] py-2 px-1.5 text-[13.5px] whitespace-nowrap no-underline transition-all duration-[130ms]",
              on
                ? "bg-[var(--paper)] font-bold text-[var(--ink)] shadow-[var(--shadow-2)]"
                : "bg-transparent font-medium text-[var(--slate-500)]",
            )}
          >
            {t.label}
          </Link>
        );
      })}
    </div>
  );
}
