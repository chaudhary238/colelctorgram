"use client";

import { ViewTransition, useEffect, useLayoutEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { navigationLanded, pushSlide, setShellMounted } from "@/lib/navState";

/**
 * Slides the next screen in on phones, and holds the loader shown while it opens (rules,
 * and the slide for going back, are in lib/navState; looks in globals.css). Wraps <main>, which is exactly one
 * screen tall, so the browser only has to snapshot what is visible.
 */
export function ScreenTransition({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  // The path of the last finished navigation: it differs from `pathname` only in the
  // render that swaps the screens, so nothing else that re-renders can slide.
  const [shown, setShown] = useState(pathname);
  const slide = pathname === shown ? "none" : pushSlide(pathname);

  useEffect(() => { setShellMounted(true); return () => setShellMounted(false); }, []);
  useLayoutEffect(() => { navigationLanded(pathname); }, [pathname]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- marks the swap as done; must follow the commit that animates
  useEffect(() => { setShown(pathname); }, [pathname]);

  return (
    <>
      <ViewTransition default="none" update={slide}>{children}</ViewTransition>
      <div className="ch-nav-loader" role="status" aria-label="Loading"><span className="ch-spinner" /></div>
    </>
  );
}
