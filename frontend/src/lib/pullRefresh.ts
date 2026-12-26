"use client";

import { useEffect, useRef, useState } from "react";

type Refresh = () => Promise<unknown>;
const handlers = new Set<Refresh>();

export const canPullRefresh = () => handlers.size > 0;
export const runPullRefresh = () => Promise.all([...handlers].map((h) => h()));

/**
 * What a pull down reloads on this page. `refresh` should fetch first and then set state,
 * so the old content stays up meanwhile, and reject if it failed. Returns a number that
 * goes up after each refresh: use it as the `key` of a list whose cards keep their own
 * like/join state, or they would go on showing the old one.
 */
export function usePullRefresh(refresh: Refresh): number {
  const latest = useRef(refresh);
  useEffect(() => { latest.current = refresh; });
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const run = async () => { await latest.current(); setVersion((v) => v + 1); };
    handlers.add(run);
    return () => { handlers.delete(run); };
  }, []);
  return version;
}
