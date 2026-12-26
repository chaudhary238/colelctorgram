"use client";

/**
 * Home suggestion cards — design_v9 FeedView.jsx `renderRec` / `PeopleRec`.
 * Full-width cards that break the tile grid in the Latest stream: Collectors to follow,
 * an upcoming event, a community to join. Each has ✕ to hide it (for this session —
 * v9 doesn't say whether dismissal should persist; session keeps it reversible).
 * PeopleRec is also the Following tab's empty state ("Follow collectors to see their
 * posts here").
 */

import { useEffect, useState } from "react";
import Link from "next/link";
import { X, Calendar } from "lucide-react";
import { api } from "@/lib/api";
import { announceFollow, onFollowChange } from "@/lib/followSync";
import { Avatar } from "@/components/ui";
import { EventCard, CommunityCard, type ApiCommunity, type ApiEvent } from "@/components/cards";
import { haptic } from "@/lib/haptics";

export interface SuggestedUser {
  id: string;
  handle: string;
  name: string;
  avatar_url?: string | null;
  city?: string | null;
  followers_count?: number;
}

export type RecKind = "people" | "event" | "community";

const DISMISS_KEY = "scorred:feedRecsHidden";

/** Today's suggested collectors. The server draws the same set all day (seeded by you +
 *  the IST date), so the browser keeps it for the session: one request per user per day
 *  instead of one per feed load. Keyed by user, so a shared browser never mixes accounts. */
export function loadSuggested(userId: string, limit = 3): Promise<SuggestedUser[]> {
  const day = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10); // IST date
  const key = `scorred:suggested:${userId}:${day}:${limit}`;
  try {
    const hit = sessionStorage.getItem(key);
    if (hit) return Promise.resolve(JSON.parse(hit) as SuggestedUser[]);
  } catch { /* storage unavailable: just fetch */ }
  return api.get<SuggestedUser[]>(`/users/me/suggested?limit=${limit}`).then((d) => {
    const list = Array.isArray(d) ? d : [];
    try { sessionStorage.setItem(key, JSON.stringify(list)); } catch { /* ignore */ }
    return list;
  });
}
export function readDismissed(): Partial<Record<RecKind, true>> {
  if (typeof window === "undefined") return {};
  try { return JSON.parse(sessionStorage.getItem(DISMISS_KEY) || "{}"); } catch { return {}; }
}
export function writeDismissed(d: Partial<Record<RecKind, true>>) {
  try { sessionStorage.setItem(DISMISS_KEY, JSON.stringify(d)); } catch { /* ignore */ }
}

const wrap: React.CSSProperties = { background: "var(--card-surface)", borderRadius: 16, margin: "0 8px 8px", padding: "14px 14px", boxShadow: "var(--card-shadow)" };

function Head({ kick, title, onHide, kickColor = "var(--plum)" }: { kick: string; title: string; onHide?: () => void; kickColor?: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
      <span style={{ fontFamily: "var(--font-mono)", fontSize: 10, fontWeight: 700, letterSpacing: ".07em", textTransform: "uppercase", color: kickColor }}>{kick}</span>
      <span style={{ flex: 1, fontSize: 14, fontWeight: 700, color: "var(--ink)" }}>{title}</span>
      {onHide && (
        <button type="button" onClick={onHide} aria-label="Hide" style={{ border: 0, background: "none", cursor: "pointer", color: "var(--ink-faint)", padding: 4, display: "flex" }}>
          <X size={15} />
        </button>
      )}
    </div>
  );
}

function PersonCell({ u }: { u: SuggestedUser }) {
  const [following, setFollowing] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => onFollowChange((c) => { if (c.handle === u.handle) setFollowing(c.following); }), [u.handle]);
  const toggle = async () => {
    if (busy) return;
    haptic();
    const next = !following;
    setFollowing(next); setBusy(true);
    try {
      if (next) await api.post(`/users/${u.handle}/follow`);
      else await api.delete(`/users/${u.handle}/follow`);
      announceFollow(u.handle, next);
    } catch { setFollowing(!next); } finally { setBusy(false); }
  };
  return (
    <div style={{ flex: 1, minWidth: 0, border: "1px solid var(--border)", borderRadius: 14, padding: "12px 6px", display: "flex", flexDirection: "column", alignItems: "center", gap: 6, textAlign: "center" }}>
      <Link href={`/profile/${u.handle}`} aria-label={`@${u.handle}`}><Avatar name={u.name} photo={u.avatar_url} size={44} /></Link>
      <div style={{ fontSize: 12, fontWeight: 700, color: "var(--ink)", maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>@{u.handle}</div>
      <div style={{ fontSize: 10.5, color: "var(--ink-faint)", lineHeight: 1.3 }}>{u.city || "Collector"}</div>
      <button type="button" onClick={toggle} disabled={busy} style={{ height: 30, padding: "0 14px", borderRadius: 999, cursor: "pointer", fontFamily: "var(--font-body)", fontSize: 12, fontWeight: 700,
        border: following ? "1px solid var(--border-strong)" : 0, background: following ? "var(--paper)" : "var(--stamp-red)", color: following ? "var(--ink)" : "#fff" }}>
        {following ? "Following" : "Follow"}
      </button>
    </div>
  );
}

/** Three collectors with Follow buttons. */
export function PeopleRow({ users }: { users: SuggestedUser[] }) {
  return <div style={{ display: "flex", gap: 8 }}>{users.slice(0, 3).map((u) => <PersonCell key={u.handle} u={u} />)}</div>;
}

export function SuggestionCard({ kind, users, event, community, onHide }: {
  kind: RecKind;
  users: SuggestedUser[];
  event: ApiEvent | null;
  community: ApiCommunity | null;
  onHide: () => void;
}) {
  if (kind === "people" && users.length) {
    return <div style={wrap}><Head kick="Suggested" title="Collectors to follow" onHide={onHide} /><PeopleRow users={users} /></div>;
  }
  if (kind === "event" && event) {
    return (
      <div style={{ ...wrap, border: "1.5px solid var(--plum)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 7, marginBottom: 10 }}>
          <Calendar size={16} strokeWidth={2} style={{ color: "var(--plum)" }} />
          <span style={{ flex: 1, fontSize: 12.5, fontWeight: 600, color: "var(--plum)" }}>Event near you</span>
          <button type="button" onClick={onHide} aria-label="Hide" style={{ border: 0, background: "none", cursor: "pointer", color: "var(--ink-faint)", padding: 4, display: "flex" }}><X size={15} /></button>
        </div>
        <EventCard event={event} />
      </div>
    );
  }
  if (kind === "community" && community) {
    return <div style={wrap}><Head kick="Community" title="Join a community" onHide={onHide} /><CommunityCard community={community} /></div>;
  }
  return null;
}
