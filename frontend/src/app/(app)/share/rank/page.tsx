"use client";

/* Share your rank — design_v9 RankShareView. Three cards: a lead card picked from your
 * standing (rank up this week → podium → climbing → big rank), then the Top 5 board and
 * the challenge. Post to Scorred feed (no XP, founder 2026-12-17) or share the PNG. */

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { api } from "@/lib/api";
import { useUser } from "@/lib/auth-context";
import { DetailHeader } from "@/components/DetailHeader";
import { type LbRow, type Standing } from "@/components/gamification";
import { RankCard, RANK_NAMES, rankCaption, type RankCardData, type RankRow, type RankVariant } from "@/components/ShareCards";
import { CardCarousel, ShareScreenFooter, usePostCard } from "@/components/ShareSheets";

interface ShareStanding extends Standing {
  xp: number; xp_week: number; ranked_up_this_week: boolean; prev_tier_name: string | null;
  above: { handle: string; name: string; points: number } | null; total: number;
}
interface Board { rows: LbRow[]; me: ShareStanding | null }

export default function ShareRankPage() {
  return <Suspense><ShareRank /></Suspense>;
}

function ShareRank() {
  const router = useRouter();
  const { user } = useUser();
  const period: "week" | "all" = useSearchParams().get("period") === "all" ? "all" : "week";
  const [board, setBoard] = useState<Board | null>(null);
  const [failed, setFailed] = useState(false);
  const [idx, setIdx] = useState(0);
  const nodeRef = useRef<HTMLDivElement>(null);
  const { post, busy } = usePostCard();

  useEffect(() => {
    api.get<Board>(`/rewards/leaderboard?period=${period}`).then(setBoard).catch(() => setFailed(true));
  }, [period]);

  const cards = useMemo<RankCardData[]>(() => {
    const me = board?.me;
    if (!board || !me || !user) return [];
    const rows: RankRow[] = board.rows.map((r, i) => ({
      name: r.is_me ? user.name : r.name, handle: r.handle, tier_id: r.tier_id, tier_name: r.tier_name, points: r.points, is_me: r.is_me, rank: i + 1,
    }));
    const pct = me.total ? (me.rank / me.total) * 100 : 100;
    const topPct = [1, 5, 10, 25, 50].find((s) => pct <= s) ?? null;
    const gap = me.above ? me.above.points - me.points : Infinity;
    const withinReach = gap <= Math.max(100, me.points * 0.5);
    const hero: RankVariant = me.ranked_up_this_week && me.prev_tier_name ? "rankup" : me.rank <= 3 ? "podium" : me.above && withinReach ? "climb" : "rank";
    // Keep the snapshot small: the top 5 plus the rows either side of you.
    const keep = rows.filter((r) => r.rank <= 5 || Math.abs(r.rank - me.rank) <= 1);
    const base = {
      kind: "rank" as const, period, handle: user.handle, name: user.name, tier_id: me.tier_id, tier_name: me.tier_name,
      prev_tier_name: me.prev_tier_name, rank: me.rank, points: me.points, top_pct: topPct,
      above: me.above ? { name: me.above.name, points: me.above.points } : null, rows: keep,
    };
    return ([hero, "board", "challenge"] as RankVariant[]).map((variant) => ({ ...base, variant }));
  }, [board, user, period]);

  const d = cards[idx];
  return (
    <div className="w-full max-w-[680px] min-h-screen flex flex-col" style={{ background: "var(--paper)" }}>
      <DetailHeader title="Share your rank" centerTitle fallback="/leaderboard" />
      {!board && !failed ? (
        <div style={{ padding: "48px 20px", textAlign: "center", color: "var(--ink-faint)" }}>Loading…</div>
      ) : !d ? (
        <div style={{ padding: 40, textAlign: "center", color: "var(--ink-faint)" }}>Earn some XP to appear on the leaderboard first.</div>
      ) : (
        <>
          <div style={{ flex: 1 }}>
            <CardCarousel idx={idx} setIdx={setIdx} nodeRef={nodeRef}
              cards={cards.map((c) => ({ key: c.variant, name: RANK_NAMES[c.variant], node: <RankCard d={c} /> }))} />
          </div>
          <ShareScreenFooter busy={busy} nodeRef={nodeRef} fileName={`scorred-rank-${d.variant}`} text={rankCaption(d)}
            onPost={() => post(rankCaption(d), ["leaderboard"], d, () => router.back())} />
        </>
      )}
    </div>
  );
}
