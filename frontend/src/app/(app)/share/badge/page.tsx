"use client";

/* Share badge — design_v9 BadgeShareView. ?b=season:<id> | first_start | rank, &fresh=1
 * when it comes from the "You earned a badge" popup ("I just earned it."). Cards:
 * Achievement unlocked, Badge count (only if you hold more than one), Trophy case. */

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { api } from "@/lib/api";
import { useUser } from "@/lib/auth-context";
import { DetailHeader } from "@/components/DetailHeader";
import { type RankCardData as RankApi, type TrophyCaseData } from "@/components/gamification";
import { BadgeCard, BADGE_NAMES, badgeCaption, badgeCardsFor, allCardBadges, type CardBadge } from "@/components/ShareCards";
import { CardCarousel, ShareScreenFooter, usePostCard } from "@/components/ShareSheets";

export default function ShareBadgePage() {
  return <Suspense><ShareBadge /></Suspense>;
}

function ShareBadge() {
  const router = useRouter();
  const { user } = useUser();
  // useSearchParams, not window.location: after router.push the page renders before the URL updates.
  const q = useSearchParams();
  const b = q.get("b") ?? "", fresh = q.get("fresh") === "1";
  const [trophy, setTrophy] = useState<TrophyCaseData | null>(null);
  const [rank, setRank] = useState<RankApi | null>(null);
  const [failed, setFailed] = useState(false);
  const [idx, setIdx] = useState(0);
  const nodeRef = useRef<HTMLDivElement>(null);
  const { post, busy } = usePostCard();

  useEffect(() => {
    if (!user?.handle) return;
    Promise.all([api.get<TrophyCaseData>(`/users/${user.handle}/badges`), api.get<RankApi>(`/users/${user.handle}/rank`)])
      .then(([t, r]) => { setTrophy(t); setRank(r); })
      .catch(() => setFailed(true));
  }, [user?.handle]);

  const cards = useMemo(() => {
    if (!trophy || !rank || !user) return [];
    const tier = { id: rank.rank.tier.id, name: rank.rank.tier.name };
    const all = allCardBadges(trophy, tier);
    const [kind, id] = b.split(":");
    const found = (kind === "season" ? all.find((x) => x.type === "season" && x.id === id)
      : kind === "first_start" ? all.find((x) => x.type === "first_start")
      : kind === "rank" ? all.find((x) => x.type === "rank") : null) ?? all[0];
    const { id: _drop, ...pick } = found as CardBadge & { id?: string };
    void _drop;
    return badgeCardsFor(trophy, tier, pick, fresh, user);
  }, [trophy, rank, user, b, fresh]);

  const d = cards[idx];
  return (
    <div className="w-full max-w-[680px] min-h-screen flex flex-col" style={{ background: "var(--paper)" }}>
      <DetailHeader title="Share badge" centerTitle fallback={user ? `/profile/${user.handle}/badges` : "/profile"} />
      {!trophy && !failed ? (
        <div style={{ padding: "48px 20px", textAlign: "center", color: "var(--ink-faint)" }}>Loading…</div>
      ) : !d ? (
        <div style={{ padding: 40, textAlign: "center", color: "var(--ink-faint)" }}>No badge to share yet.</div>
      ) : (
        <>
          <div style={{ flex: 1 }}>
            <CardCarousel idx={idx} setIdx={setIdx} nodeRef={nodeRef}
              cards={cards.map((c) => ({ key: c.variant, name: BADGE_NAMES[c.variant], node: <BadgeCard d={c} /> }))} />
          </div>
          <ShareScreenFooter busy={busy} nodeRef={nodeRef} fileName={`scorred-badge-${d.variant}`} text={badgeCaption(d)}
            onPost={() => post(badgeCaption(d), ["badges"], d, () => router.back())} />
        </>
      )}
    </div>
  );
}
