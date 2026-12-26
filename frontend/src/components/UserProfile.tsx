"use client";

import { cdnImg, cdnSrcSet, SIZES } from "@/lib/cdn";
import { Fragment, useEffect, useLayoutEffect, useRef, useState, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  LayoutGrid, BarChart3, CalendarDays, Eye, EyeOff, Clock,
  MessageCircle, ShieldCheck, Star, Camera, Lock,
  MoreHorizontal, Check, Menu, Plus, SlidersHorizontal, List, Layers, Pin, ChevronDown, X, Share2,
} from "lucide-react";
import { FilterSheet, AppliedFilterTags, SortDropdown, fsActiveCount, type FsField, type FsValues } from "@/components/FilterSheet";
import { ShelfView, shelfItems } from "@/components/ShelfView";
import { CollectionShareSheet, ItemShareSheet, type CollShareItem } from "@/components/ShareSheets";
import { ADD_CATEGORIES } from "@/lib/catalog";
import { api } from "@/lib/api";
import { usePullRefresh } from "@/lib/pullRefresh";
import { announceFollow } from "@/lib/followSync";
import { placeLabel } from "@/lib/utils";
import { AuthUser, useUser } from "@/lib/auth-context";
import { Avatar, Money, Segmented, ProductPhoto, Tag, EmptyNote, Button, IconButton, compactNum, toneVar, ShimmerImg } from "@/components/ui";
import { PostCard, SharedListingCard, type ApiPost, type ApiRefListing } from "@/components/cards";
import { EditProfileSheet, type EditProfileStage } from "@/components/EditProfileSheet";
import { FollowListModal } from "@/components/FollowListModal";
import { VouchGiveSheet, VouchListModal, VouchRequestModal } from "@/components/VouchSheets";
import { ProfileMoreMenu } from "@/components/ProfileMoreMenu";
import { TokenCard } from "@/components/ScanTokens";
import { AccountDrawer } from "@/components/AccountDrawer";
import { RewardCard, BadgeShelf, TopSeasonBadge, AvatarFrame, fireToast } from "@/components/gamification";
import { haptic } from "@/lib/haptics";
import { busyWhile } from "@/lib/navState";

/* ── Types ──────────────────────────────────────────────────────── */

interface ProfileUser {
  id: string;
  handle: string;
  name: string;
  bio: string | null;
  city: string | null;
  country: string | null; // DV8 — "City, Country" labels via placeLabel
  avatar_url: string | null;
  avatar_tone?: string | null; // v8 EditAvatarView colour pick
  interests: string[];
  rating: number;
  rating_count: number;
  followers_count: number;
  following_count: number;
  active_listings_count: number;
  portfolio_value: number; // paise
  is_following?: boolean;
  // Vouches (DF-36a)
  vouches_received_count: number;
  vouches_given_count: number;
  my_vouch?: { relation: string | null; note: string | null } | null;
  vouch_requested?: boolean;
  // Presence (DF-36a) — last_active_at, null when the profile hides it
  last_active_at?: string | null;
  /** This viewer may not see the collection (server-enforced; never true for the owner). */
  collection_hidden?: boolean;
  /** public | followers | private — owner only, null for visitors. */
  privacy_portfolio?: string | null;
}

interface CollectionItem {
  id: string;
  sku: string | null;
  custom_title: string | null;
  /** Server-resolved display name: custom_title → catalogue title → sku (QA §5). */
  title?: string | null;
  brand?: string | null;
  status: string;
  /** paise — null for non-owner viewers (DV8-03: purchase price is private). */
  value: number | null;
  is_listed: boolean;
  photo_count: number;
  image_url?: string | null;
  preorder_eta?: string | null;
  /** date | month | quarter | year | tbd — owner-only (nulled for visitors). "tbd"
      is an ANSWER, not a gap: v8 buckets it under "Date to be announced". */
  preorder_window_precision?: string | null;
  /** paise — owner-only. Drives the PO calendar's "Balance due" line + price gap. */
  preorder_total?: number | null;
  /** paise — owner-only. Subtracted from the total for "Balance due" (v8 :343). */
  preorder_deposit?: number | null;
  /** Where it's on order — the PO calendar's sub-line (v8 :372). Owner-only. */
  preorder_seller?: string | null;
  /** ISO date the pre-order was placed. Owner-only. */
  preorder_ordered_at?: string | null;
  /** figures | diecast | kits | designer | tcg — owner value, catalogue fallback. */
  category?: string | null;
  /** paise — catalogue est. retail, finish-flow price anchor (v8 CompleteItems:95). */
  est_value?: number | null;
  /** v8 :451 — teal NEW DB chip on a DB-contribution tile whose entry the user
      created. Sent by the API since the DV8 parity pass (audit §9#25). */
  is_new_to_db?: boolean;
  is_wishlisted?: boolean;
  // DV8-03 completeness + DV8-11 filter fields
  condition?: string | null;
  is_complete?: boolean;
  listing_status?: "available" | "sold" | null;
  /** v9 pins (public): 1..4 in pin order, null when not pinned. */
  pin?: number | null;
  /** v8 sold treatment — set by POST /items/{id}/sold (with or without a listing). */
  sold_at?: string | null;
}

/** Sold check (v8): the item's own sold_at stamp OR a listing that closed as sold —
    an offline sale never had a listing, so listing_status alone under-counts. */
const isSoldItem = (i: CollectionItem) => i.sold_at != null || i.listing_status === "sold";

/** DV8-03 — server-computed portfolio summary on GET /users/{h}/collection. */
interface Portfolio {
  item_count: number;
  /** v8 :66 — the Items pill counts the whole shelf, sold history included. */
  shelf_count?: number;
  complete_count: number;
  incomplete_count: number;
  /** paise — null for visitors until the collection is complete (value_shared). */
  value: number | null;
  value_shared: boolean;
}

interface RawPost {
  id: string;
  type: string;
  body: string;
  images: string[];
  category: string | null;
  likes_count: number;
  comments_count: number;
  saves_count: number;
  created_at: string;
  // GET /users/{h}/posts now runs the SAME serializer as the feed (audit §9#45
  // resolved) — ISO cards ("Looking for"), tagged-item chips and review stars
  // render from these on the profile too.
  title?: string | null;
  iso_item?: string | null;
  iso_budget?: number | null;
  iso_cond?: string | null;
  iso_city?: string | null;
  ref_sku?: string | null;
  ref_sku_title?: string | null;
  ref_sku_brand?: string | null;
  review_rating?: number | null;
  // Share-to-Feed "showcase" posts (backend contract, DV8 P0-1): the shared
  // listing inline + the community the post went to. Null on plain posts.
  community_name?: string | null;
  ref_listing?: ApiRefListing | null;
  /** v9 share-card snapshot — the card is the post's picture. */
  share_card?: ApiPost["share_card"];
  // Viewer/author state the shared serializer also sends — passed through so the
  // profile's cards agree with the feed (liked hearts, badges, poll votes).
  community_id?: string | null;
  badge?: ApiPost["badge"];
  likers?: ApiPost["likers"];
  poll_options?: ApiPost["poll_options"];
  my_poll_vote?: number | null;
  is_liked?: boolean;
  is_saved?: boolean;
  is_following?: boolean;
  is_official?: boolean;
}


type Tab = "collection" | "posts";

/* Presence label from last_active_at (DF-36a) — "Online now" within 5 min. */
function presenceLabel(iso: string | null | undefined): { text: string; online: boolean } | null {
  if (!iso) return null;
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return null;
  const mins = Math.floor((Date.now() - then) / 60000);
  if (mins < 5) return { text: "Online now", online: true };
  if (mins < 60) return { text: `Active ${mins}m ago`, online: false };
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return { text: `Active ${hrs}h ago`, online: false };
  const days = Math.floor(hrs / 24);
  return { text: `Active ${days}d ago`, online: false };
}

/* ── SKU → category / tone (no catalogue join on the web yet) ────── */

const SKU_CAT: Record<string, { key: string; label: string; tone: string }> = {
  FIG: { key: "figures", label: "Action Figures", tone: "red" },
  KIT: { key: "kits", label: "Kits & Lego", tone: "forest" },
  DSN: { key: "designer", label: "Designer & Blind Boxes", tone: "plum" },
  DCS: { key: "diecast", label: "Diecast", tone: "teal" },
  TCG: { key: "tcg", label: "TCG", tone: "gold" },
};
function skuPrefix(sku: string | null): string {
  const m = (sku ?? "").match(/SKU-([A-Z]+)-/);
  return m ? m[1] : "";
}
// QA #17 — group by the item's real category (the API sends it: owner value with
// catalogue fallback). The SKU-prefix parse only ever matched seeded SKU-XXX rows;
// user entries are UGC-… so everything real landed in "Other".
const CAT_TONE: Record<string, { key: string; label: string; tone: string }> = {
  figures: SKU_CAT.FIG, kits: SKU_CAT.KIT, designer: SKU_CAT.DSN, diecast: SKU_CAT.DCS, tcg: SKU_CAT.TCG,
};
function catForItem(it: CollectionItem) {
  return CAT_TONE[it.category ?? ""] ?? SKU_CAT[skuPrefix(it.sku)] ?? { key: "other", label: "Other", tone: "bone" };
}
/** QA #5/#16 — the money an item represents: a pre-order commits preorder_total
    (the add forms zero `value` for POs); everything else is what you paid. */
const amountFor = (i: CollectionItem) => (i.status === "preorder" ? (i.preorder_total ?? i.value) : i.value);
// Prefer the server-resolved `title` (custom_title → catalogue title → sku). The old
// client-side chain stays as the fallback so nothing breaks if an older/cached payload
// arrives without it — items added from the Database carry only a `sku`, which is why
// this used to render raw SKU codes in Owned (QA 2026-08-05 §5).
function titleForItem(it: CollectionItem): string {
  return it.title || it.custom_title || it.sku || "Item";
}
const paiseToRupees = (p: number) => Math.round(p / 100);

/* ── Main component ─────────────────────────────────────────────── */

interface UserProfileProps {
  handle: string;
  isOwn: boolean;
}

export function UserProfile({ handle, isOwn }: UserProfileProps) {
  const router = useRouter();
  const { user: authUser, setUser } = useUser();
  const [profile, setProfile] = useState<ProfileUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [posts, setPosts] = useState<RawPost[] | null>(null);
  const [collection, setCollection] = useState<CollectionItem[] | null>(null);
  const [portfolio, setPortfolio] = useState<Portfolio | null>(null);
  const [isFollowing, setIsFollowing] = useState(false);
  const [followLoading, setFollowLoading] = useState(false);
  const [showEdit, setShowEdit] = useState(false);
  // Which stage the edit sheet opens on: the form, or the v8 EditAvatarView
  // (?edit=avatar deep-link + the header avatar's camera pip, v8 :252).
  const [editStage, setEditStage] = useState<EditProfileStage>("form");
  const [showFollowModal, setShowFollowModal] = useState<"followers" | "following" | null>(null);
  const [showVouchGive, setShowVouchGive] = useState(false);
  const [showVouchList, setShowVouchList] = useState<"received" | "given" | null>(null);
  const [showVouchRequest, setShowVouchRequest] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const [showAccountMenu, setShowAccountMenu] = useState(false); // ≡ account drawer (v7)

  const loadProfile = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.get<ProfileUser>(`/users/${handle}`);
      setProfile(data);
      setIsFollowing(data.is_following ?? false);
    } catch {
      setProfile(null);
    } finally {
      setLoading(false);
    }
  }, [handle]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loadProfile flips its own loading flag synchronously; fetch-on-mount
    loadProfile();
  }, [loadProfile]);

  // Deep-link from Settings: /profile?edit=profile|avatar opens the edit sheet (DF-22/23);
  // /profile?vouch=request opens the vouch-request flow (v4 Settings "Vouches & endorsements").
  // /profile?show=following opens the Following list (Rewards "Vouch for a collector" earn row).
  useEffect(() => {
    if (!isOwn || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("edit")) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot deep-link read on mount
      setShowEdit(true);
      setEditStage(params.get("edit") === "avatar" ? "avatar" : "form");
      window.history.replaceState(null, "", window.location.pathname);
    } else if (params.get("vouch") === "request") {
      setShowVouchRequest(true);
      window.history.replaceState(null, "", window.location.pathname);
    } else if (params.get("show") === "following" || params.get("show") === "followers") {
      setShowFollowModal(params.get("show") as "following" | "followers");
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, [isOwn]);

  // Deep-link from a chat's "Leave a vouch" CTA (DV6-07): /profile/<handle>?vouch=give
  // opens the give-vouch sheet on another collector's profile.
  useEffect(() => {
    if (isOwn || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("vouch") === "give") {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot deep-link read on mount
      setShowVouchGive(true);
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, [isOwn]);

  const loadTab = useCallback(async (t: Tab) => {
    if (t === "posts" && posts === null) {
      const data = await api.getAll<{ items: RawPost[] }>(`/users/${handle}/posts`, 50).catch(() => ({ items: [] }));
      setPosts(data.items);
    } else if (t === "collection" && collection === null) {
      const data = await api.getAll<{ items: CollectionItem[]; portfolio?: Portfolio }>(`/users/${handle}/collection`, 60)
        .catch(() => ({ items: [] as CollectionItem[], portfolio: undefined }));
      setCollection(data.items);
      setPortfolio(data.portfolio ?? null);
    }
  }, [handle, posts, collection]);

  // v9: Posts is a tab inside the collection, so both load once the profile is in —
  // the collection first (it's what the page opens on), then posts.
  useEffect(() => {
    if (loading) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loadTab awaits the API before setting state
    loadTab("collection").then(() => loadTab("posts"));
  }, [loading, loadTab]);

  // Pull down to refresh (My Space only, see PullToRefresh). The open tab and filters stay.
  usePullRefresh(async () => {
    const [me, col, own] = await Promise.all([
      api.get<ProfileUser>(`/users/${handle}`),
      api.getAll<{ items: CollectionItem[]; portfolio?: Portfolio }>(`/users/${handle}/collection`, 60),
      api.getAll<{ items: RawPost[] }>(`/users/${handle}/posts`, 50),
    ]);
    setProfile(me);
    setCollection(col.items);
    setPortfolio(col.portfolio ?? null);
    setPosts(own.items);
  });

  async function toggleFollow() {
    if (!profile) return;
    haptic();
    setFollowLoading(true);
    try {
      if (isFollowing) {
        await api.delete(`/users/${profile.handle}/follow`);
        setIsFollowing(false);
        setProfile((p) => (p ? { ...p, followers_count: Math.max(0, p.followers_count - 1) } : p));
        fireToast(`Unfollowed @${profile.handle}`); // v8 ProfileView:353
        announceFollow(profile.handle, false);
      } else {
        // v8 :353 toast with SERVER-truth XP — "· +2 XP" only when the response
        // says the grant landed (re-follows the ledger counted stay plain).
        const res = await api.post<{ xp_granted?: boolean } | undefined>(`/users/${profile.handle}/follow`);
        setIsFollowing(true);
        setProfile((p) => (p ? { ...p, followers_count: p.followers_count + 1 } : p));
        fireToast(res?.xp_granted ? `Following @${profile.handle} · +2 XP` : `Following @${profile.handle}`);
        announceFollow(profile.handle, true);
      }
    } catch {
      /* ignore */
    }
    setFollowLoading(false);
  }

  async function startMessage() {
    if (!profile) return;
    try {
      const t = await busyWhile(api.post<{ id: string }>("/threads", { other_user_id: profile.id }));
      router.push(`/chat/${t.id}`);
    } catch {
      /* ignore */
    }
  }

  function handleProfileSaved(updated: AuthUser) {
    setUser(updated);
    setProfile((p) => (p ? { ...p, ...updated } : p));
  }

  // Optimistic vouch state (give / edit / remove) — keeps the CTA + In count truthful.
  function handleVouchSaved(next: { relation: string; note: string } | null) {
    setProfile((p) => {
      if (!p) return p;
      const had = !!p.my_vouch;
      const delta = next && !had ? 1 : !next && had ? -1 : 0;
      return { ...p, my_vouch: next, vouches_received_count: Math.max(0, p.vouches_received_count + delta) };
    });
  }

  /* ── Render ───────────────────────────────────────────────────── */

  if (loading) {
    return (
      <div style={{ padding: "18px 16px" }}>
        <div className="flex items-start gap-3.5 animate-pulse">
          <div className="w-[76px] h-[76px] rounded-full bg-[var(--bone-deep)]" />
          <div className="flex-1 space-y-2 pt-1">
            <div className="h-5 w-40 rounded bg-[var(--bone-deep)]" />
            <div className="h-3.5 w-28 rounded bg-[var(--bone)]" />
            <div className="h-3.5 w-48 rounded bg-[var(--bone)]" />
          </div>
        </div>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="flex items-center justify-center py-20">
        <p className="text-sm text-[var(--ink-faint)]">User not found.</p>
      </div>
    );
  }

  // v4 shows presence for everyone incl. `you` ('Online now'). On the own profile
  // we know the viewer is online; for others derive from last_active_at.
  const presence = isOwn ? { text: "Online now", online: true } : presenceLabel(profile.last_active_at);
  const firstName = profile.name.split(" ")[0];


  const avatarEl = profile.avatar_url ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={cdnImg(profile.avatar_url, 228)} alt={profile.name} className="rounded-full object-cover" style={{ width: 76, height: 76 }} />
  ) : (
    // v8 EditAvatarView — the chosen avatar tone wins over the name-hash colour.
    <Avatar name={profile.name} color={profile.avatar_tone ? toneVar(profile.avatar_tone) : undefined} size={76} />
  );

  return (
    <>
      {/* Identity header */}
      <div style={{ padding: "18px 16px 0" }}>
        {/* avatar + 3 key stat tiles */}
        {/* v9 [6]: on small phones (<360px) the avatar/stats gap tightens 18 → 10. */}
        <div className="gap-[18px] max-[359px]:gap-[10px]" style={{ display: "flex", alignItems: "center" }}>
          <div style={{ flexShrink: 0, display: "flex", flexDirection: "column", alignItems: "center" }}>
            <div style={{ position: "relative" }}>
              {isOwn ? (
                // v8 :252 — the header avatar goes straight to the photo stage.
                <button
                  onClick={() => { setEditStage("avatar"); setShowEdit(true); }}
                  aria-label="Change profile photo"
                  style={{ position: "relative", background: "none", border: "none", padding: 0, cursor: "pointer", display: "block" }}
                >
                  {avatarEl}
                  {/* v8 ProfileView :256 — camera pip (supersedes QA 6.6's pencil; v8 wins). */}
                  <span style={{ position: "absolute", bottom: -2, right: -2, width: 26, height: 26, borderRadius: "50%", background: "var(--stamp-red)", color: "var(--paper)", border: "2.5px solid var(--paper)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                    <Camera size={13} />
                  </span>
                </button>
              ) : avatarEl}
              {/* v3 §2.2: gold avatar frame for Pioneers & Early Believers */}
              <AvatarFrame handle={profile.handle} />
              {/* the user's top season badge as a corner medallion */}
              <TopSeasonBadge handle={profile.handle} />
            </div>
          </div>

          {/* DV7-01 — ONE stat row beside the avatar: Followers / Following / Vouches.
              v7 consolidated the old emoji-tile trio + the separate 4-up stat card into
              this single row (Deals is gone with the deal flow), which buys back a full
              row of vertical space above the fold. Vouches is In+Out combined — the
              modal still splits them. */}
          <div style={{ flex: 1, display: "flex", alignItems: "stretch" }}>
            {[
              { label: "Followers", n: profile.followers_count, onClick: () => setShowFollowModal("followers") },
              { label: "Following", n: profile.following_count, onClick: () => setShowFollowModal("following") },
              { label: "Vouches", n: profile.vouches_received_count + profile.vouches_given_count, onClick: () => setShowVouchList("received") },
            ].map(({ label, n, onClick }, i) => (
              // v8 :274 — divider and button are SIBLINGS in the row (Fragment), so the
              // three stat buttons share the width equally; nesting them skewed the first.
              <Fragment key={label}>
                {i > 0 && <span style={{ width: 1, alignSelf: "center", height: 30, background: "var(--border)", flexShrink: 0 }} />}
                <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", alignItems: "center" }}>
                <button
                  onClick={onClick}
                  title={n.toLocaleString("en-IN")}
                  style={{ width: "100%", minWidth: 0, background: "none", border: "none", padding: "4px 2px", cursor: "pointer", display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}
                >
                  {/* v8 writes color var(--s900) — an undefined token (typo of --slate-900); we render the intended slate-900. */}
                  <span style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 18, color: "var(--slate-900)", lineHeight: 1, letterSpacing: "-0.03em", fontFeatureSettings: '"tnum" 1', whiteSpace: "nowrap" }}>
                    {compactNum(n)}
                  </span>
                  {/* v9 [6]: 10px slate-500 (9px, no tracking below 360px) so Followers / Following don't touch. */}
                  <span className="text-[10px] tracking-[0.03em] max-[359px]:text-[9px] max-[359px]:tracking-normal" style={{ fontWeight: 600, color: "var(--slate-500)", textTransform: "uppercase", whiteSpace: "nowrap" }}>{label}</span>
                </button>
                {/* v9 [2]: "Request a vouch" became "+ Ask" under the Vouches count. */}
                {isOwn && label === "Vouches" && (
                  <button type="button" onClick={() => setShowVouchRequest(true)} aria-label="Request a vouch"
                    style={{ marginTop: -1, background: "none", border: "none", padding: 0, cursor: "pointer", fontFamily: "var(--font-body)", fontSize: 11.5, fontWeight: 700, color: "var(--verified-teal)" }}>
                    + Ask
                  </button>
                )}
                </div>
              </Fragment>
            ))}
          </div>
        </div>

        {/* v9 [2] (founder 2026-12-17, reverses v8 25-Aug): the badges sit on the NAME line,
            beside ☰, saving a row. A long name pushes badges + ☰ onto the next line, right-
            aligned. Then handle · city · presence, then bio. */}
        <div style={{ marginTop: 14 }}>
          <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "6px 10px" }}>
            <div style={{ minWidth: 0, fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 20, letterSpacing: "-0.025em", color: "var(--ink)", lineHeight: 1.2 }}>
              {profile.name}
            </div>
            <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
            <BadgeShelf handle={profile.handle} />
            {isOwn ? (
              // ≡ → the account drawer. NOT mobile-only any more: v7's latest batch deleted
              // the Refer/Settings squares beside the rank card and moved that whole set in
              // here, so hiding it above lg would strand Refer / Earn points / Badges / Log
              // out on desktop. v8 :296 — a 38×34 soft square, not the 40×40 IconButton.
              <button
                onClick={() => setShowAccountMenu(true)}
                aria-label="Menu"
                style={{
                  width: 38, height: 34, borderRadius: 10, flexShrink: 0, cursor: "pointer",
                  border: "1px solid var(--border-strong)", background: "var(--paper-soft)", color: "var(--ink)",
                  display: "flex", alignItems: "center", justifyContent: "center",
                }}
              >
                <Menu size={18} strokeWidth={2} />
              </button>
            ) : (
              // Judgment: v8 puts the visitor ⋯ in the DetailHeader's trailing slot; our web
              // pages have no such chrome on desktop, so it lives here next to the name.
              <IconButton icon={<MoreHorizontal size={18} />} onClick={() => setShowMore(true)} />
            )}
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 7, marginTop: 4, flexWrap: "wrap" }}>
            <span style={{ fontSize: 13, color: "var(--slate-400)" }}>
              @{profile.handle}{placeLabel(profile) ? ` · ${placeLabel(profile)}` : ""}
            </span>
            {presence && (
              <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <span style={{ width: 6, height: 6, borderRadius: "50%", background: presence.online ? "var(--forest)" : "var(--ink-ghost)" }} />
                <span style={{ fontSize: 12, color: presence.online ? "var(--forest)" : "var(--ink-faint)", fontWeight: presence.online ? 600 : 400 }}>{presence.text}</span>
              </span>
            )}
          </div>
          {profile.bio && (
            <div style={{ fontSize: 13.5, color: "var(--ink-soft)", lineHeight: 1.55, marginTop: 7 }}>{profile.bio}</div>
          )}
        </div>

        {/* Collector rank card (GM-15) — "Earn points" + "Leaderboard" only. v7's latest
            batch deleted the Refer / Settings squares that used to sit alongside it
            (`Rewards.jsx` now reads `{isMe && null}`); both moved into the ≡ drawer, which
            is why that drawer is no longer mobile-only. */}
        <RewardCard handle={profile.handle} isMe={isOwn} />
        {isOwn && <TokenCard />}

        {/* actions — other people's profiles only. v9 [8] button rule: Follow is the main
            action (red); Message and Vouch are outlines. */}
        {isOwn ? null : (
          <div style={{ display: "flex", flexDirection: "column", gap: 9, marginTop: 14 }}>
            <div style={{ display: "flex", gap: 9 }}>
              <Button variant={isFollowing ? "secondary" : "primary"} style={{ flex: 1, justifyContent: "center" }} disabled={followLoading} onClick={toggleFollow}>
                {isFollowing ? "Following" : "Follow"}
              </Button>
              <Button variant="secondary" style={{ flex: 1, justifyContent: "center", background: "var(--paper)", color: "var(--ink)" }} icon={<MessageCircle size={16} />} onClick={startMessage}>Message</Button>
            </div>
            <Button
              variant="secondary"
              style={{ width: "100%", justifyContent: "center", background: "var(--paper)", borderColor: "var(--verified-teal)", color: "var(--verified-teal)" }}
              icon={profile.my_vouch ? <Check size={17} strokeWidth={2.6} /> : <ShieldCheck size={17} strokeWidth={2} />}
              onClick={() => setShowVouchGive(true)}
            >
              {profile.my_vouch ? "Vouched · Edit" : `Vouch for ${firstName}`}
            </Button>
          </div>
        )}
      </div>

      {/* v9 [2]: ONE tab bar inside the collection (Owned · Wishlist · DB adds · Posts). */}
      <div style={{ padding: "16px 16px 28px" }}>
        <CollectionTab items={collection} portfolio={portfolio} isOwn={isOwn} posts={posts} profile={profile} />
      </div>

      {/* Overlays */}
      {isOwn && (
        <AccountDrawer
          open={showAccountMenu}
          onClose={() => setShowAccountMenu(false)}
          onEditProfile={() => { setEditStage("form"); setShowEdit(true); }}
        />
      )}
      {showEdit && isOwn && authUser && (
        <EditProfileSheet user={authUser} initialStage={editStage} onClose={() => setShowEdit(false)} onSaved={handleProfileSaved} />
      )}
      {showFollowModal && (
        <FollowListModal
          handle={profile.handle}
          tab={showFollowModal}
          counts={{ followers: profile.followers_count, following: profile.following_count }}
          onClose={() => setShowFollowModal(null)}
        />
      )}
      {showVouchGive && !isOwn && (
        <VouchGiveSheet
          targetHandle={profile.handle}
          targetName={profile.name}
          existing={profile.my_vouch ?? null}
          onClose={() => setShowVouchGive(false)}
          onSaved={handleVouchSaved}
        />
      )}
      {showVouchList && (
        <VouchListModal
          handle={profile.handle}
          mode={showVouchList}
          isOwn={isOwn}
          onClose={() => setShowVouchList(null)}
          // v8 :479-481 — header CTAs jump into the request / give flows.
          onRequest={isOwn ? () => { setShowVouchList(null); setShowVouchRequest(true); } : undefined}
          onVouch={!isOwn ? () => { setShowVouchList(null); setShowVouchGive(true); } : undefined}
        />
      )}
      {showVouchRequest && isOwn && (
        <VouchRequestModal myHandle={profile.handle} onClose={() => setShowVouchRequest(false)} />
      )}
      {showMore && !isOwn && (
        <ProfileMoreMenu
          targetId={profile.id}
          targetHandle={profile.handle}
          targetName={profile.name}
          avatarUrl={profile.avatar_url}
          onClose={() => setShowMore(false)}
          onBlocked={() => router.push("/feed")}
        />
      )}
    </>
  );
}

/* ── Collection tab — design_v9 ProfileCollection.jsx (founder 2026-12-17) ──────────
   One sticky tab bar: Owned · Wishlist (owner) · DB adds · Posts. Above it the Portfolio
   Value and Items pills, or the finish banner in their place while items are incomplete.
   Toolbar (19 Dec): view picker ("View as": Grid / List / Shelf / Chart; Shelf and Chart are
   Owned-only), PO Calendar, the private eye (hides the WHOLE collection, Posts included),
   Share, Add item. Grid/List get a results row (count · Clear · Filter · sort), removable
   filter tags, 24 per page with "Show N more". Long-press an owned item to pin it (max 4,
   public); pins lead the grid and fill the Shelf. */
type CollTab = "owned" | "wishlist" | "intel" | "posts";
const COL_PAGE = 24;
const COL_SORTS = [
  { id: "recent", label: "Recently added" },
  { id: "value_desc", label: "Value: high to low" },
  { id: "value_asc", label: "Value: low to high" },
  { id: "name", label: "Name (A–Z)" },
];

/** ₹22.3K / ₹1.2M — v9 Money short (portfolio pill). */
function shortInr(rupees: number): string {
  if (rupees < 1000) return `₹${rupees.toLocaleString("en-IN")}`;
  if (rupees < 1e6) return `₹${(Math.floor(rupees / 100) / 10).toFixed(1).replace(/\.0$/, "")}K`;
  return `₹${(Math.floor(rupees / 1e5) / 10).toFixed(1).replace(/\.0$/, "")}M`;
}

/** 450ms press-and-hold → onLong; swallows the click that follows and the context menu. */
function useLongPress(onLong?: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fired = useRef(false);
  if (!onLong) return {};
  const clear = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; };
  return {
    onPointerDown: () => { fired.current = false; clear(); timer.current = setTimeout(() => { fired.current = true; onLong(); }, 450); },
    onPointerUp: clear, onPointerLeave: clear, onPointerCancel: clear,
    onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); clear(); fired.current = true; onLong(); },
    onClickCapture: (e: React.MouseEvent) => { if (fired.current) { e.stopPropagation(); e.preventDefault(); fired.current = false; } },
  };
}

function PinMark({ small }: { small?: boolean }) {
  const d = small ? 16 : 20;
  return (
    <span aria-label="Pinned" style={{ position: "absolute", top: small ? 2 : 6, left: small ? 2 : 6, width: d, height: d, borderRadius: 999, background: "var(--stamp-red)", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", boxShadow: "0 1px 4px rgba(0,0,0,0.25)", zIndex: 2 }}>
      <Pin size={small ? 9 : 11} strokeWidth={2.4} />
    </span>
  );
}

const statusOf = (i: CollectionItem) =>
  isSoldItem(i) ? "sold" : i.listing_status === "available" ? "listed" : i.status === "preorder" ? "preorder" : "inhand";

function CollectionTab({ items, portfolio, isOwn, posts, profile }: {
  items: CollectionItem[] | null; portfolio: Portfolio | null; isOwn: boolean;
  posts: RawPost[] | null; profile: ProfileUser;
}) {
  const router = useRouter();
  const [seg, setSeg] = useState<CollTab>("owned");
  const [view, setView] = useState<"grid" | "list" | "shelf" | "chart" | "calendar">("grid");
  const [lastView, setLastView] = useState<"grid" | "list" | "shelf" | "chart">("grid");
  const [viewMenu, setViewMenu] = useState(false);
  // One switch for the whole collection, shared with Settings > "Who can see my collection".
  const { setUser } = useUser();
  const [collectionVis, setCollectionVis] = useState(profile.privacy_portfolio ?? "public");
  const [savingVis, setSavingVis] = useState(false);
  const colPrivate = collectionVis !== "public";
  const barRef = useRef<HTMLDivElement>(null);
  const [barWidth, setBarWidth] = useState(999);
  const narrowBar = barWidth < 340; // Add item becomes a red +
  const barShown = items !== null && seg !== "posts";
  useLayoutEffect(() => {
    const el = barRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setBarWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [barShown]);
  const [cf, setCf] = useState<FsValues>({ needsInfo: false, status: [], cats: [] });
  const [sheet, setSheet] = useState<string | null>(null);
  const [sort, setSort] = useState("recent");
  const [shown, setShown] = useState(COL_PAGE);
  const [pressItem, setPressItem] = useState<CollectionItem | null>(null);
  // v9 share cards: the collection / shelf sheet (owner's Share button) and one item's card.
  const [shareColl, setShareColl] = useState<null | "collection" | "shelf">(null);
  const [shareItem, setShareItem] = useState<CollectionItem | null>(null);
  const [pinOverride, setPinOverride] = useState<Record<string, number | null>>({});

  // Private collection, seen by a visitor: one lock card in place of value, items and tabs.
  if (profile.collection_hidden) {
    return (
      <div style={{ textAlign: "center", padding: "30px 20px 36px", marginTop: 4, borderTop: "1px solid var(--slate-200)" }}>
        <div style={{ width: 62, height: 62, borderRadius: 999, border: "2px solid var(--ink)", display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto" }}>
          <Lock size={26} strokeWidth={1.9} style={{ color: "var(--ink)" }} />
        </div>
        <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 17, color: "var(--ink)", marginTop: 14 }}>This collection is private</div>
        <div style={{ fontSize: 13, color: "var(--ink-mute)", marginTop: 6, lineHeight: 1.45 }}>@{profile.handle} keeps their portfolio value and items to themselves.</div>
      </div>
    );
  }

  if (items === null) {
    return (
      <div className="grid grid-cols-2 gap-3">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="aspect-square rounded-xl bg-[var(--bone-deep)] animate-pulse" />
        ))}
      </div>
    );
  }

  const pinOf = (i: CollectionItem) => (i.id in pinOverride ? pinOverride[i.id] : i.pin ?? null);
  const withPins = items.map((i) => ({ ...i, pin: pinOf(i) }));
  const pinnedCount = withPins.filter((i) => i.pin).length;

  // "owned" = owned + pre-order (DV7-01); wishlist / intel are their own tabs.
  const owned = withPins.filter((i) => i.status !== "wishlist" && i.status !== "intel");
  const clientSum = items.filter((i) => i.status === "owned" && !isSoldItem(i)).reduce((s, i) => s + (i.value ?? 0), 0);
  const portfolioValue = portfolio ? portfolio.value : clientSum;
  const incompleteCount = portfolio?.incomplete_count ?? 0;
  const completeCount = portfolio?.complete_count ?? owned.length;
  const itemCount = portfolio?.item_count ?? owned.length;
  const valueShared = portfolio ? portfolio.value_shared : isOwn;
  // Nobody sees money until every item is complete, the owner included (v9, 19 Dec).
  const hideMoney = incompleteCount > 0;

  const segItems = seg === "owned" ? owned : seg === "posts" ? [] : withPins.filter((i) => i.status === seg);
  const presentCats = ADD_CATEGORIES.filter((c) => segItems.some((i) => catForItem(i).key === c.id));
  const COL_DEF: FsValues = { needsInfo: false, status: [], cats: [] };
  const COL_FIELDS: FsField[] = [
    ...(isOwn && seg === "owned" ? [{ id: "needsInfo", label: "Needs condition or price", type: "toggle" as const }] : []),
    ...(seg === "owned" ? [{ id: "status", label: "Status", type: "multi" as const, options: [
      { id: "inhand", label: `In hand · ${owned.filter((i) => statusOf(i) === "inhand").length}` },
      { id: "preorder", label: `Pre-order · ${owned.filter((i) => statusOf(i) === "preorder").length}` },
      { id: "listed", label: `Listed for sale · ${owned.filter((i) => statusOf(i) === "listed").length}` },
      { id: "sold", label: `Sold · ${owned.filter((i) => statusOf(i) === "sold").length}` },
    ] }] : []),
    { id: "cats", label: "Category", type: "multi" as const, options: presentCats.map((c) => ({ id: c.id, label: `${c.chipLabel} · ${segItems.filter((i) => catForItem(i).key === c.id).length}` })) },
  ];
  const runCol = (f: FsValues) => segItems.filter((i) => {
    const cats = (f.cats as string[]) ?? [];
    const sts = (f.status as string[]) ?? [];
    if (cats.length && !cats.includes(catForItem(i).key)) return false;
    if (seg === "owned" && sts.length && !sts.includes(statusOf(i))) return false;
    if (f.needsInfo && (isSoldItem(i) || i.is_complete !== false)) return false;
    return true;
  });
  const filtered = [...runCol(cf)];
  const amount = (i: CollectionItem) => amountFor(i) ?? 0;
  if (sort === "value_desc") filtered.sort((a, b) => amount(b) - amount(a));
  else if (sort === "value_asc") filtered.sort((a, b) => amount(a) - amount(b));
  else if (sort === "name") filtered.sort((a, b) => titleForItem(a).localeCompare(titleForItem(b)));
  // Pins lead the Owned tab (for everyone — pins are public), in pin order.
  const ordered = seg === "owned"
    ? [...filtered.filter((i) => i.pin).sort((a, b) => (a.pin ?? 0) - (b.pin ?? 0)), ...filtered.filter((i) => !i.pin)]
    : filtered;
  const visibleItems = ordered.slice(0, shown);
  const colActive = fsActiveCount(COL_FIELDS, cf, COL_DEF);

  const VIEWS = [
    { id: "grid" as const, Icon: LayoutGrid, label: "Grid" },
    { id: "list" as const, Icon: List, label: "List" },
    { id: "shelf" as const, Icon: Layers, label: "Shelf" },
    { id: "chart" as const, Icon: BarChart3, label: "Chart" },
  ];
  const onCal = view === "calendar";
  const cur = VIEWS.find((v) => v.id === (onCal ? lastView : view)) ?? VIEWS[0];

  function changeTab(t: CollTab) {
    setSeg(t); setCf(COL_DEF); setShown(COL_PAGE); setSheet(null);
    if (t !== "owned" && t !== "posts" && !["grid", "list"].includes(view)) { setView("grid"); setLastView("grid"); }
  }
  async function togglePrivate() {
    if (savingVis) return;
    const was = collectionVis;
    const next = colPrivate ? "public" : "private";
    setSavingVis(true);
    setCollectionVis(next);
    try {
      setUser(await api.patch<AuthUser>("/users/me", { privacy_portfolio: next }));
      fireToast(next === "private" ? "Collection is private · only you can see it" : "Collection is public");
    } catch {
      setCollectionVis(was);
      fireToast("Couldn't save. Try again");
    } finally {
      setSavingVis(false);
    }
  }
  async function togglePin(it: CollectionItem) {
    const was = it.pin ?? null;
    if (!was && pinnedCount >= 4) { fireToast("You can pin up to 4 items — unpin one first"); return; }
    setPinOverride((m) => ({ ...m, [it.id]: was ? null : pinnedCount + 1 }));
    try {
      const r = was ? await api.delete<{ pin: null }>(`/items/${it.id}/pin`) : await api.post<{ pin: number }>(`/items/${it.id}/pin`);
      setPinOverride((m) => ({ ...m, [it.id]: r?.pin ?? null }));
      fireToast(was ? "Unpinned" : "Pinned to the top of your collection");
    } catch (e) {
      setPinOverride((m) => ({ ...m, [it.id]: was }));
      fireToast(e instanceof Error ? e.message : "Couldn't update the pin");
    }
  }
  const pinProps = (it: CollectionItem) => ({
    pinned: seg === "owned" && !!it.pin,
    onLongPress: isOwn && seg === "owned" && !isSoldItem(it) && it.status === "owned" ? () => setPressItem(it) : undefined,
  });

  const sheetStyle = (inner: React.ReactNode, onClose: () => void, label: string) => (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label={label}>
      <div onClick={onClose} style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,0.4)" }} />
      <div className="relative w-full sm:rounded-[20px]" style={{ maxWidth: 480, background: "var(--paper)", borderRadius: "20px 20px 0 0", paddingBottom: "calc(22px + env(safe-area-inset-bottom))", boxShadow: "var(--shadow-4)" }}>
        <div style={{ width: 36, height: 4, borderRadius: 999, background: "var(--border-strong)", margin: "10px auto 12px" }} />
        {inner}
      </div>
    </div>
  );
  const act: React.CSSProperties = { display: "flex", alignItems: "center", gap: 12, width: "100%", height: 54, padding: "0 18px", border: "none", borderTop: "1px solid var(--border)", background: "none", cursor: "pointer", fontFamily: "var(--font-body)", fontSize: 15, fontWeight: 600, color: "var(--ink)", textAlign: "left" };
  const sq = (on: boolean): React.CSSProperties => ({ width: 38, height: 38, boxSizing: "border-box", flexShrink: 0, padding: 0, borderRadius: 10, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center",
    border: `1px solid ${on ? "var(--ink)" : "var(--border-strong)"}`, background: on ? "var(--ink)" : "var(--paper-soft)", color: on ? "var(--paper)" : "var(--ink)" });

  return (
    <div>
      {isOwn && colPrivate && (
        <div style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 11.5, color: "var(--ink-mute)", margin: "0 2px 10px" }}>
          <EyeOff size={14} style={{ flexShrink: 0 }} /> {collectionVis === "followers"
            ? "Only followers can see your collection and posts here."
            : "Your collection is private. Visitors see no value, items or posts here."}
        </div>
      )}

      {/* v9 (19 Dec): while any item is incomplete the owner sees this banner INSTEAD of the
          value and item count; finishing the items brings them back. */}
      {isOwn && incompleteCount > 0 && (
        <Link href="/collection/finish" style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 14, padding: "11px 14px", borderRadius: 14, border: "1px solid var(--grail-gold)", background: "var(--grail-gold-soft)", textDecoration: "none", color: "inherit" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Lock size={14} style={{ color: "var(--grail-gold-deep)", flexShrink: 0 }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: "var(--ink)" }}>Finish items to see your value</div>
              <div style={{ fontSize: 11.5, color: "var(--ink-mute)", marginTop: 2 }}>{completeCount} of {itemCount} items complete · +{incompleteCount * 20} XP to finish</div>
            </div>
            <span style={{ fontSize: 12.5, fontWeight: 700, color: "var(--grail-gold-deep)", whiteSpace: "nowrap" }}>Finish {incompleteCount} →</span>
          </div>
          <div style={{ height: 5, borderRadius: 3, background: "rgba(0,0,0,0.08)", overflow: "hidden" }}>
            <div style={{ width: `${(completeCount / Math.max(itemCount, 1)) * 100}%`, height: "100%", background: "var(--grail-gold-deep)", borderRadius: 3 }} />
          </div>
        </Link>
      )}

      {/* Portfolio value + item count. */}
      {!(isOwn && hideMoney) && (
      <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
        {/* The value pill takes the room it needs (the short ₹227.6K never clips); Items shrinks. */}
        <div style={{ flex: "1.7 1 0", minWidth: 0, background: "var(--paper-soft)", border: "1px solid var(--border)", borderRadius: 999, padding: "9px 14px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
          <span style={{ fontSize: 12, color: "var(--ink-faint)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}>{!isOwn && !valueShared ? "Value not shared" : "Portfolio Value"}</span>
          <span style={{ whiteSpace: "nowrap", display: "flex", alignItems: "center", gap: 5, flexShrink: 0 }}>
            {!isOwn && !valueShared ? (
              <span style={{ fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: 15, color: "var(--ink-faint)" }}>—</span>
            ) : (
              /* v9 Money short: ₹22.3K / ₹1.2M, full value on hover. */
              <span title={`₹${paiseToRupees(portfolioValue ?? 0).toLocaleString("en-IN")}`} style={{ fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: 15, color: "var(--ink)", fontFeatureSettings: '"tnum" 1' }}>
                {shortInr(paiseToRupees(portfolioValue ?? 0))}
              </span>
            )}
          </span>
        </div>
        <div style={{ flex: "1 1 0", minWidth: 0, background: "var(--paper-soft)", border: "1px solid var(--border)", borderRadius: 999, padding: "9px 14px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
          <span style={{ fontSize: 12, color: "var(--ink-faint)" }}>Items</span>
          <span style={{ fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: 15, color: "var(--ink)", fontFeatureSettings: '"tnum" 1' }}>
            {portfolio ? portfolio.shelf_count ?? portfolio.item_count : owned.length}
          </span>
        </div>
      </div>
      )}

      {/* v9: one tab bar, sticky while scrolling. */}
      {/* Sticks UNDER the mobile header (AppBar on /profile, the back bar on /profile/[handle]),
          at the top on desktop — the community-hub offset (QA #11). */}
      <div className="top-[56px] lg:top-0" style={{ position: "sticky", zIndex: 4, background: "var(--paper)", margin: "0 -16px 12px", padding: "8px 16px", borderBottom: "1px solid var(--slate-200)" }}>
        <Segmented<CollTab> value={seg} onChange={changeTab} options={[
          { id: "owned", label: "Owned" },
          ...(isOwn ? [{ id: "wishlist" as const, label: "Wishlist" }] : []),
          { id: "intel", label: "DB adds" },
          { id: "posts", label: "Posts" },
        ]} />
      </div>

      {/* v9 (19 Dec): view picker · PO Calendar | private eye · Share · Add item. Posts has no toolbar. */}
      {seg !== "posts" && (
      <div ref={barRef} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, marginBottom: 14 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button type="button" onClick={() => setViewMenu(true)} aria-label="Change view" aria-expanded={viewMenu}
            style={{ height: 38, boxSizing: "border-box", flexShrink: 0, display: "flex", alignItems: "center", gap: 5, padding: "0 8px 0 10px", borderRadius: 10, cursor: "pointer",
              border: `1px solid ${onCal ? "var(--border-strong)" : "var(--ink)"}`, background: onCal ? "var(--paper-soft)" : "var(--ink)", color: onCal ? "var(--ink)" : "var(--paper)",
              fontFamily: "var(--font-body)", fontWeight: 600, fontSize: 13, whiteSpace: "nowrap" }}>
            <cur.Icon size={17} strokeWidth={2} />{barWidth >= 280 && cur.label /* 320px phones: icon only, so the row fits */}
            <ChevronDown size={14} strokeWidth={2} />
          </button>
          {isOwn && (
            <button type="button" onClick={() => { if (onCal) setView(lastView); else { changeTab("owned"); setView("calendar"); } }}
              aria-label="PO Calendar" aria-pressed={onCal} title="PO Calendar · pre-order dates" style={sq(onCal)}>
              <CalendarDays size={18} />
            </button>
          )}
        </div>
        {isOwn && (
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
            <button type="button" onClick={togglePrivate} disabled={savingVis} aria-label="Private collection" aria-pressed={colPrivate}
              title={collectionVis === "private" ? "Private · only you" : collectionVis === "followers" ? "Followers only" : "Public · everyone"} style={sq(colPrivate)}>
              {colPrivate ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
            {/* Icon-only Share: the Shelf card in Shelf view, else the Collection card. */}
            <button type="button" onClick={() => setShareColl(view === "shelf" ? "shelf" : "collection")}
              aria-label={view === "shelf" ? "Share shelf" : "Share collection"} title={view === "shelf" ? "Share your shelf" : "Share your collection"} style={sq(false)}>
              <Share2 size={17} />
            </button>
            {/* Keeps its label when there is room, else a red + (small phones). */}
            <Link href="/db" aria-label="Add item" title="Add item" style={{ height: 38, minWidth: 38, boxSizing: "border-box", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", gap: 5, padding: narrowBar ? 0 : "0 10px", borderRadius: 10,
              border: "1px solid var(--stamp-red)", background: "var(--stamp-red)", color: "#fff", fontFamily: "var(--font-body)", fontWeight: 600, fontSize: 12.5, whiteSpace: "nowrap", textDecoration: "none" }}>
              {narrowBar ? <Plus size={20} strokeWidth={2.4} /> : <><Plus size={16} strokeWidth={2.4} />Add item</>}
            </Link>
          </div>
        )}
      </div>
      )}

      {viewMenu && sheetStyle(<>
        <div style={{ padding: "0 18px 12px", fontSize: 15, fontWeight: 700, color: "var(--ink)" }}>View as</div>
        {VIEWS.filter((v) => seg === "owned" || v.id === "grid" || v.id === "list").map((v) => {
          const on = (onCal ? lastView : view) === v.id;
          return (
            <button key={v.id} type="button" onClick={() => { setView(v.id); setLastView(v.id); setViewMenu(false); }}
              style={{ ...act, height: 52, background: on ? "var(--bone)" : "none", fontWeight: on ? 700 : 600 }}>
              <v.Icon size={18} strokeWidth={on ? 2 : 1.75} /><span style={{ flex: 1 }}>{v.label}</span>
              {on && <Check size={18} strokeWidth={2.2} style={{ color: "var(--stamp-red-ink)" }} />}
            </button>
          );
        })}
      </>, () => setViewMenu(false), "View as")}

      <>
          {seg === "posts" && <PostsTab posts={posts} profile={profile} isOwn={isOwn} />}

          {seg !== "posts" && (view === "grid" || view === "list") && (
            <>
              <div style={{ display: "flex", alignItems: "center", gap: 12, margin: "0 2px 10px" }}>
                <span style={{ flex: 1, fontSize: 12, color: "var(--ink-faint)" }}>
                  {filtered.length} {filtered.length === 1 ? "item" : "items"}{filtered.length !== segItems.length ? ` of ${segItems.length}` : ""}
                  {colActive > 0 && <> · <button type="button" onClick={() => { setCf(COL_DEF); setShown(COL_PAGE); }} style={{ border: "none", background: "none", padding: 0, cursor: "pointer", fontFamily: "var(--font-body)", fontSize: 12, fontWeight: 600, color: "var(--stamp-red-ink)" }}>Clear</button></>}
                </span>
                <button type="button" onClick={() => setSheet("all")} aria-label="Filters" style={{ display: "inline-flex", alignItems: "center", gap: 4, border: "none", background: "none", padding: 0, cursor: "pointer", fontFamily: "var(--font-body)", fontSize: 12, fontWeight: 600, color: colActive ? "var(--stamp-red-ink)" : "var(--ink-mute)" }}>
                  <SlidersHorizontal size={14} />Filter{colActive > 0 ? ` · ${colActive}` : ""}
                </button>
                <SortDropdown value={sort} options={hideMoney ? COL_SORTS.filter((o) => !o.id.startsWith("value")) : COL_SORTS} onChange={setSort} />
              </div>
              <AppliedFilterTags fields={COL_FIELDS} value={cf} defaults={COL_DEF} onChange={(v) => { setCf(v); setShown(COL_PAGE); }} onOpen={setSheet} style={{ marginBottom: 10 }} />

              {view === "grid" ? (
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 11 }}>
                  {visibleItems.map((it) => <ItemTile key={it.id} item={it} isOwn={isOwn} hideMoney={hideMoney} {...pinProps(it)} />)}
                </div>
              ) : (
                <div style={{ background: "var(--paper-soft)", border: "1px solid var(--border)", borderRadius: 13, overflow: "hidden" }}>
                  {visibleItems.map((it, i) => <CollectionRow key={it.id} item={it} isOwn={isOwn} hideMoney={hideMoney} last={i === visibleItems.length - 1} {...pinProps(it)} />)}
                </div>
              )}
              {ordered.length > visibleItems.length && (
                <button type="button" onClick={() => setShown((n) => n + COL_PAGE)} style={{ width: "100%", height: 44, marginTop: 12, borderRadius: 12, cursor: "pointer", border: "1px solid var(--border-strong)", background: "var(--paper-soft)", fontFamily: "var(--font-body)", fontSize: 13.5, fontWeight: 600, color: "var(--ink)" }}>
                  Show {Math.min(COL_PAGE, ordered.length - visibleItems.length)} more · {ordered.length - visibleItems.length} left
                </button>
              )}
              {filtered.length === 0 && (
                <EmptyNote>
                  {segItems.length && colActive ? "Nothing matches these filters." : isOwn ? "Nothing here yet — add from the Scorred database." : "Private or empty."}
                </EmptyNote>
              )}
              {sheet && (
                <FilterSheet fields={COL_FIELDS} value={cf} defaults={COL_DEF} focus={sheet}
                  subtitle={seg === "owned" ? "Your collection" : seg === "wishlist" ? "Wishlist" : "DB adds"} noun={["item", "items"]}
                  countFor={(d) => runCol(d).length}
                  onApply={(v) => { setCf(v); setShown(COL_PAGE); setSheet(null); }} onClose={() => setSheet(null)} />
              )}
            </>
          )}

          {seg === "owned" && view === "shelf" && (
            <ShelfView isOwn={isOwn} items={shelfItems(owned.filter((i) => !isSoldItem(i) && i.status === "owned")).map((i) => ({
              id: i.id, title: titleForItem(i), image: i.image_url ?? null, tone: catForItem(i).tone, pinned: !!i.pin,
            }))} />
          )}
          {/* QA #16/#18 — sold copies are history (out of the donut). */}
          {seg === "owned" && view === "chart" && <PortfolioChart items={owned.filter((i) => !isSoldItem(i))} inHand={items.filter((i) => i.status === "owned" && !isSoldItem(i)).length} preorder={items.filter((i) => i.status === "preorder").length} showValues={!hideMoney && valueShared} portfolioValue={portfolioValue} />}
          {seg === "owned" && view === "calendar" && <PortfolioCalendar items={items} />}
      </>

      {pressItem && sheetStyle(<>
        <div style={{ padding: "0 18px 12px", fontSize: 14, fontWeight: 700, color: "var(--ink)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{titleForItem(pressItem)}</div>
        {(() => {
          const isPinned = !!pinOf(pressItem);
          const full = !isPinned && pinnedCount >= 4;
          return (
            <button type="button" disabled={full} onClick={() => { const it = pressItem; setPressItem(null); togglePin({ ...it, pin: pinOf(it) }); }} style={{ ...act, height: 52, color: full ? "var(--ink-faint)" : "var(--ink)", cursor: full ? "default" : "pointer" }}>
              <Pin size={18} style={{ color: full ? "var(--ink-faint)" : "var(--stamp-red-ink)" }} />
              <span style={{ flex: 1 }}>{isPinned ? "Unpin" : "Pin to top"}</span>
              <span style={{ fontSize: 12, fontWeight: 500, color: "var(--ink-faint)" }}>{full ? "4 of 4 pinned — unpin one first" : `${pinnedCount}/4`}</span>
            </button>
          );
        })()}
        {isOwn && (pressItem.status === "owned" || pressItem.status === "preorder") && !isSoldItem(pressItem) && (
          <button type="button" onClick={() => { const it = pressItem; setPressItem(null); setShareItem(it); }} style={{ ...act, height: 52 }}>
            <Share2 size={18} style={{ color: "var(--ink-mute)" }} /><span style={{ flex: 1 }}>Share card</span>
          </button>
        )}
        <button type="button" onClick={() => { const id = pressItem.id; setPressItem(null); router.push(`/item/${id}`); }} style={{ ...act, height: 52 }}>
          <Eye size={18} style={{ color: "var(--ink-mute)" }} /><span style={{ flex: 1 }}>Open item</span>
        </button>
        <button type="button" onClick={() => setPressItem(null)} style={{ ...act, height: 52, color: "var(--ink-mute)", fontWeight: 500 }}>
          <X size={18} /><span style={{ flex: 1 }}>Cancel</span>
        </button>
      </>, () => setPressItem(null), "Item options")}

      {shareColl && (() => {
        const toShare = (i: CollectionItem): CollShareItem => ({ id: i.id, title: titleForItem(i), image: i.image_url ?? null, tone: catForItem(i).tone, cat: catForItem(i).key });
        const held = owned.filter((i) => !isSoldItem(i) && (i.status === "owned" || i.status === "preorder"));
        // The API sends the collection newest first.
        return (
          <CollectionShareSheet handle={profile.handle} owned={held.map(toShare)}
            shelf={shelfItems(owned.filter((i) => !isSoldItem(i) && i.status === "owned")).map(toShare)}
            initialTab={shareColl} catLabel={(k) => ADD_CATEGORIES.find((c) => c.id === k)?.short ?? "Other"}
            onClose={() => setShareColl(null)} />
        );
      })()}
      {shareItem && (
        <ItemShareSheet handle={profile.handle} onClose={() => setShareItem(null)} item={{
          id: shareItem.id, title: titleForItem(shareItem), tone: catForItem(shareItem).tone, status: shareItem.status,
          meta: shareItem.brand ?? "",
          photos: shareItem.image_url ? [{ src: shareItem.image_url, mine: (shareItem.photo_count ?? 0) > 0 }] : [],
        }} />
      )}
    </div>
  );
}

/* ── List view row — design_v9 CollectionRow ── */
function CollectionRow({ item, isOwn, hideMoney, last, pinned, onLongPress }: { item: CollectionItem; isOwn: boolean; hideMoney: boolean; last: boolean; pinned?: boolean; onLongPress?: () => void }) {
  const router = useRouter();
  const lp = useLongPress(onLongPress);
  const c = catForItem(item);
  const sold = isSoldItem(item);
  const gapText = isOwn && !sold && item.is_complete === false ? gapLabelFor(item) : null;
  const href = item.status === "intel" || item.status === "wishlist" ? (item.sku ? `/db/${item.sku}` : null) : `/item/${item.id}`;
  const value = amountFor(item);
  return (
    <div {...lp} role="button" tabIndex={0} onClick={() => href && router.push(href)}
      style={{ display: "flex", alignItems: "center", gap: 11, padding: "9px 12px", borderBottom: last ? "none" : "1px solid var(--border)", cursor: "pointer", userSelect: "none", WebkitTouchCallout: "none" }}>
      <div style={{ position: "relative", width: 46, height: 46, borderRadius: 9, overflow: "hidden", flexShrink: 0, filter: sold ? "grayscale(1)" : "none", opacity: sold ? 0.62 : 1 }}>
        <ProductPhoto tone={c.tone} src={item.image_url ?? null} ratio="1/1" rounded={0} />
        {pinned && <PinMark small />}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13.5, fontWeight: 600, color: sold ? "var(--ink-faint)" : "var(--ink)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{titleForItem(item) || "Unknown item"}</div>
        <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 3, minWidth: 0 }}>
          {sold ? <Tag kind="sold">Sold</Tag> : item.listing_status === "available" ? <Tag kind="sale">Listed</Tag> : item.status === "preorder" ? <Tag kind="po">PO</Tag> : null}
          <span style={{ fontSize: 11.5, color: "var(--ink-faint)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{[item.brand, c.label].filter(Boolean).join(" · ")}</span>
        </div>
      </div>
      {item.status !== "intel" && item.status !== "wishlist" && (
        gapText
          ? <button type="button" onClick={(e) => { e.stopPropagation(); router.push("/collection/finish"); }} style={{ padding: 0, border: "none", background: "none", cursor: "pointer", fontFamily: "var(--font-body)", fontSize: 11.5, fontWeight: 700, color: "var(--grail-gold-deep)", flexShrink: 0, maxWidth: 92, textAlign: "right" }}>{gapText} →</button>
          : value && !hideMoney ? <span style={{ fontSize: 12.5, color: sold ? "var(--ink-faint)" : "var(--ink-mute)", textDecoration: sold ? "line-through" : "none", flexShrink: 0 }}><Money value={paiseToRupees(value)} /></span> : null
      )}
    </div>
  );
}

function gapLabelFor(item: CollectionItem): string | null {
  if (item.is_complete !== false) return null;
  const gaps: string[] = [];
  if (item.status === "preorder") {
    // v8 itemGaps: an explicit "not announced yet" (tbd) is an answer, not a gap;
    // a pre-order's price is its TOTAL (value stays the fallback for old rows).
    if (!item.preorder_eta && item.preorder_window_precision !== "tbd") gaps.push("Add ETA");
    if (!item.preorder_total && !item.value) gaps.push("Add price");
  } else {
    if (!item.condition) gaps.push("Add condition");
    if (!item.value) gaps.push("Add price");
  }
  if (gaps.length === 0) return "Add details"; // server says incomplete; trust it
  return gaps.length > 1 ? "Add details" : gaps[0];
}

function ItemTile({ item, isOwn, hideMoney, pinned, onLongPress }: { item: CollectionItem; isOwn: boolean; hideMoney: boolean; pinned?: boolean; onLongPress?: () => void }) {
  const router = useRouter();
  const lp = useLongPress(onLongPress);
  const c = catForItem(item);
  const [wishlisted, setWishlisted] = useState(!!item.is_wishlisted);
  const [busy, setBusy] = useState(false);
  const sold = isSoldItem(item);
  // A sold copy shows its struck-through value, never a "finish it" marker.
  const gapText = isOwn && !sold ? gapLabelFor(item) : null;

  async function toggleWishlist(e: React.MouseEvent) {
    e.stopPropagation();
    if (busy) return;
    setBusy(true);
    haptic();
    const next = !wishlisted;
    setWishlisted(next); // optimistic
    try {
      const res = await api.post<{ wishlisted: boolean }>(`/items/${item.id}/wishlist`);
      setWishlisted(res.wishlisted);
    } catch {
      setWishlisted(!next); // revert
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      {...lp}
      onClick={() => {
        // v8 :440 — a tile without a catalogue destination goes nowhere: DB
        // Contributions have "no catalogue detail page yet" when the entry is
        // still missing. Wishlist/intel rows render on the catalogue entry
        // (/db/{sku}), owned/pre-order/sold copies on the item page.
        if (item.status === "intel" || item.status === "wishlist") {
          if (item.sku) router.push(`/db/${item.sku}`);
          return;
        }
        router.push(`/item/${item.id}`);
      }}
      role="button"
      tabIndex={0}
      style={{
        background: "var(--paper-soft)", border: "1px solid var(--border)", borderRadius: 13,
        overflow: "hidden", display: "flex", flexDirection: "column", cursor: "pointer",
        userSelect: "none", WebkitTouchCallout: "none",
      }}
    >
      {/* v8 :449 — the WHOLE media block (photo AND its tag) dims for a sold copy:
          grayscale(1) at 62% opacity, so even the Sold tag reads as a record. */}
      <div style={{ position: "relative", filter: sold ? "grayscale(1)" : "none", opacity: sold ? 0.62 : 1 }}>
        {pinned && <PinMark />}
        {item.image_url ? (
          <div style={{ position: "relative", aspectRatio: "1/1", overflow: "hidden" }}>
            <ShimmerImg src={cdnImg(item.image_url, 480)} srcSet={cdnSrcSet(item.image_url, [256, 480, 960])} sizes={SIZES.tile} alt={titleForItem(item)} loading="lazy" decoding="async" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
          </div>
        ) : (
          /* v8 :450 — bare placeholder, no brand caption on collection tiles. */
          <ProductPhoto tone={c.tone} ratio="1/1" rounded={0} />
        )}
        {/* v8 :451 — "NEW DB" chip, top-LEFT, on a contribution that created its entry. */}
        {item.status === "intel" && item.is_new_to_db && (
          <div style={{ position: "absolute", top: 7, left: 7, fontSize: 10, fontWeight: 700, color: "var(--paper)", background: "var(--verified-teal)", padding: "2px 6px", borderRadius: 5 }}>NEW DB</div>
        )}
        {/* ONE top-right tag, mutually exclusive by priority: Sold → Listed → PO.
            Listed reads the server's listing_status (not the stale is_listed flag). */}
        {sold ? (
          <div style={{ position: "absolute", top: 7, right: 7 }}><Tag kind="sold">Sold</Tag></div>
        ) : item.listing_status === "available" ? (
          <div style={{ position: "absolute", top: 7, right: 7 }}><Tag kind="sale">Listed</Tag></div>
        ) : item.status === "preorder" ? (
          <div style={{ position: "absolute", top: 7, right: 7 }}><Tag kind="po">PO</Tag></div>
        ) : null}
        {/* Wishlist-for-others button — only on someone else's collection (DF-24).
            Icon law (2026-07-11): Star = wishlist; Bookmark is save-content only. */}
        {!isOwn && (
          <button
            onClick={toggleWishlist}
            aria-label={wishlisted ? "Remove from wishlist" : "Add to wishlist"}
            title={wishlisted ? "Remove from your wishlist" : "Add to your wishlist"}
            style={{
              position: "absolute", bottom: 7, right: 7, width: 28, height: 28, borderRadius: 7,
              border: "none", cursor: busy ? "wait" : "pointer",
              background: wishlisted ? "var(--stamp-red)" : "rgba(20,17,15,0.52)", color: "var(--paper)",
              display: "flex", alignItems: "center", justifyContent: "center",
            }}
          >
            <Star size={14} fill={wishlisted ? "currentColor" : "none"} strokeWidth={wishlisted ? 0 : 1.75} />
          </button>
        )}
      </div>
      <div style={{ padding: "8px 9px 10px" }}>
        <div
          style={{
            fontSize: 12.5, fontWeight: 600, lineHeight: 1.25, color: sold ? "var(--ink-faint)" : "var(--ink)",
            display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden", minHeight: 31,
          }}
        >
          {titleForItem(item)}
        </div>
        {/* No price on wishlist / DB-contribution tiles — you don't own them, so the
            number would read as portfolio value it isn't (DV7-01). DV8-03: an incomplete
            owned tile's value line becomes the gold "Add … →" marker into the finish
            flow; visitors (null value) get no number and no marker. v8: a sold tile's
            value is struck through in faint ink — no longer value you hold. */}
        {item.status !== "wishlist" && item.status !== "intel" && (
          sold && item.value != null && !hideMoney ? (
            <div style={{ fontSize: 12.5, marginTop: 5, color: "var(--ink-faint)" }}>
              <Money value={paiseToRupees(item.value)} strike />
            </div>
          ) : gapText ? (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); router.push(`/collection/finish?item=${encodeURIComponent(item.id)}`); }}
              style={{
                marginTop: 5, padding: 0, border: "none", background: "none", cursor: "pointer", textAlign: "left",
                fontFamily: "var(--font-body)", fontSize: 12.5, fontWeight: 700, color: "var(--grail-gold-deep)",
              }}
            >
              {gapText} →
            </button>
          ) : !sold && !hideMoney && amountFor(item) != null ? (
            <div style={{ fontSize: 12.5, marginTop: 5, color: "var(--ink-mute)" }}>
              <Money value={paiseToRupees(amountFor(item) ?? 0)} />
            </div>
          ) : null
        )}
      </div>
    </div>
  );
}

// SVG donut by category value — converted from design ProfileCollection PortfolioChart.
// DV7-01 adds the in-hand vs pre-order split above the donut: the donut answers "what
// kinds of things do I own", this answers "how much of it has actually landed".
function PortfolioChart({ items, inHand, preorder, showValues = true, portfolioValue }: {
  items: CollectionItem[]; inHand: number; preorder: number;
  /** False until every item is complete (owner included): slices go by item count
      and no amounts show anywhere. */
  showValues?: boolean;
  /** Server-computed total (the source of truth the pill already uses). */
  portfolioValue?: number | null;
}) {
  const byCat: Record<string, { count: number; value: number; label: string; tone: string }> = {};
  items.forEach((i) => {
    const c = catForItem(i);
    byCat[c.key] = byCat[c.key] || { count: 0, value: 0, label: c.label, tone: c.tone };
    byCat[c.key].count++;
    byCat[c.key].value += amountFor(i) ?? 0;
  });
  const tokenTone: Record<string, string> = {
    red: "var(--stamp-red)", forest: "var(--forest)", plum: "var(--plum)", teal: "var(--verified-teal)", gold: "var(--grail-gold)", bone: "var(--ink-mute)",
  };
  const rows = Object.values(byCat).sort((a, b) => (showValues ? b.value - a.value : 0) || b.count - a.count);
  if (rows.length === 0) return <EmptyNote>No items to chart yet.</EmptyNote>;

  const valueTotal = rows.reduce((s, v) => s + v.value, 0);
  // Visitors get no per-item money, so slice the donut by count when value is
  // all-zero — an empty ring told them nothing.
  const sliceBy: "value" | "count" = showValues && valueTotal > 0 ? "value" : "count";
  const total = (sliceBy === "value" ? valueTotal : rows.reduce((s, v) => s + v.count, 0)) || 1;
  const totalCount = rows.reduce((s, v) => s + v.count, 0);
  const cx = 100, cy = 100, R = 76, ir = 44;
  // Cumulative start fraction per slice, computed purely (no closure mutation
  // during render — react-hooks/immutability).
  const START = -Math.PI / 2;
  const pcts = rows.map((v) => (sliceBy === "value" ? v.value : v.count) / total);
  const offsets = pcts.map((_, i) => pcts.slice(0, i).reduce((s, x) => s + x, 0));
  const slices = rows.map((v, idx) => {
    const pct = pcts[idx];
    const sweep = pct * 2 * Math.PI;
    const sa = START + offsets[idx] * 2 * Math.PI;
    const ea = sa + sweep;
    let pathD: string;
    if (pct > 0.9999) {
      pathD = `M ${cx} ${cy - R} A ${R} ${R} 0 1 1 ${cx} ${cy + R} A ${R} ${R} 0 1 1 ${cx} ${cy - R} M ${cx} ${cy - ir} A ${ir} ${ir} 0 1 0 ${cx} ${cy + ir} A ${ir} ${ir} 0 1 0 ${cx} ${cy - ir} Z`;
    } else {
      const lg = sweep > Math.PI ? 1 : 0;
      const x1 = cx + R * Math.cos(sa), y1 = cy + R * Math.sin(sa);
      const x2 = cx + R * Math.cos(ea), y2 = cy + R * Math.sin(ea);
      const xi1 = cx + ir * Math.cos(sa), yi1 = cy + ir * Math.sin(sa);
      const xi2 = cx + ir * Math.cos(ea), yi2 = cy + ir * Math.sin(ea);
      pathD = `M ${xi1} ${yi1} L ${x1} ${y1} A ${R} ${R} 0 ${lg} 1 ${x2} ${y2} L ${xi2} ${yi2} A ${ir} ${ir} 0 ${lg} 0 ${xi1} ${yi1} Z`;
    }
    return { ...v, pct, pathD };
  });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {/* in hand vs pre-order */}
      <div style={{ display: "flex", gap: 10 }}>
        <div style={{ flex: 1, background: "var(--bone)", borderRadius: 13, padding: "11px 14px", display: "flex", alignItems: "center", gap: 9 }}>
          <Check size={16} style={{ color: "var(--forest)", flexShrink: 0 }} />
          <span>
            <span style={{ display: "block", fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: 17, color: "var(--ink)" }}>{inHand}</span>
            <span style={{ display: "block", fontSize: 11, color: "var(--ink-mute)" }}>in hand</span>
          </span>
        </div>
        <div style={{ flex: 1, background: "var(--grail-gold-soft)", borderRadius: 13, padding: "11px 14px", display: "flex", alignItems: "center", gap: 9 }}>
          <Clock size={16} style={{ color: "var(--grail-gold-deep)", flexShrink: 0 }} />
          <span>
            <span style={{ display: "block", fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: 17, color: "var(--ink)" }}>{preorder}</span>
            <span style={{ display: "block", fontSize: 11, color: "var(--ink-mute)" }}>pre-order</span>
          </span>
        </div>
      </div>
      <div style={{ display: "flex", justifyContent: "center" }}>
        <svg width={200} height={200} viewBox="0 0 200 200">
          <circle cx={cx} cy={cy} r={(R + ir) / 2} fill="none" stroke="var(--bone)" strokeWidth={R - ir + 1} />
          {slices.map((s) => (
            <path key={s.label} d={s.pathD} style={{ fill: tokenTone[s.tone] || "var(--ink-mute)" }} stroke="var(--paper)" strokeWidth={2.5} />
          ))}
          <text x={cx} y={cy - 4} textAnchor="middle" style={{ fontFamily: "var(--font-mono)", fontSize: "22px", fontWeight: 700, fill: "var(--ink)" }}>{totalCount}</text>
          <text x={cx} y={cy + 13} textAnchor="middle" style={{ fontFamily: "var(--font-body)", fontSize: "11px", fill: "var(--ink-faint)" }}>items</text>
        </svg>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 11, padding: "0 2px" }}>
        {slices.map((s) => (
          <div key={s.label} style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div style={{ width: 10, height: 10, borderRadius: "50%", background: tokenTone[s.tone] || "var(--ink-mute)", flexShrink: 0 }} />
            <span style={{ flex: 1, fontSize: 13.5, fontWeight: 600 }}>{s.label}</span>
            <span style={{ fontSize: 12, color: "var(--ink-faint)", fontFamily: "var(--font-mono)" }}>{s.count} · {Math.round(s.pct * 100)}%</span>
            {sliceBy === "value" && (
              <span style={{ fontSize: 12, color: "var(--ink-mute)", fontFamily: "var(--font-mono)", minWidth: 76, textAlign: "right" }}>
                <Money value={paiseToRupees(s.value)} />
              </span>
            )}
          </div>
        ))}
      </div>
      {showValues && (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingTop: 12, borderTop: "1px solid var(--border)" }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: "var(--ink-soft)" }}>Portfolio value</span>
          <span style={{ fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: 15, color: "var(--stamp-red-ink)" }}><Money value={paiseToRupees(portfolioValue ?? valueTotal)} /></span>
        </div>
      )}
    </div>
  );
}

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MONTH_SHORT = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

/* v8 ProfileCollection.jsx `poWindow` — a pre-order's release window as one shape:
   bucket (label + numeric sort), the 48px mini tile's two lines, and the eta sentence.
   v8 reads structured parts (etaPrecision/etaYear/etaMonth/etaDay/etaQuarter); our API
   stores free text + an owner-only precision, so this parses "12 Mar 2026" / "March
   2026" / "Q3 2026" / "2026" / "TBD" into the same buckets. */
interface PoWindow {
  bucketKey: string;
  bucketLabel: string;
  sort: number;
  tileTop: string;
  tileBottom: string;
  eta: string;
}
function poWindow(it: CollectionItem): PoWindow {
  const raw = (it.preorder_eta ?? "").trim();
  const lower = raw.toLowerCase();
  // v8: precision "tbd" is an explicit answer; no eta at all lands in the same bucket.
  if (it.preorder_window_precision === "tbd" || !raw || lower.includes("to be announced") || lower === "tbd" || lower === "tba") {
    return { bucketKey: "zzzz", bucketLabel: "Date to be announced", sort: 99999999, tileTop: "TBD", tileBottom: "·", eta: "Release date not announced yet" };
  }
  const yearMatch = raw.match(/(20\d{2})/);
  const y = yearMatch ? Number(yearMatch[1]) : null;
  const monthIdx = MONTH_NAMES.findIndex((m, i) => lower.includes(m.toLowerCase()) || lower.includes(MONTH_SHORT[i].toLowerCase()));
  if (monthIdx >= 0) {
    const yy = y ?? 2026; // v8 defaults an unstated year to 2026
    const dayMatch = raw.match(/\b([0-3]?\d)\b/);
    const day = dayMatch ? Number(dayMatch[1]) : null;
    const hasDay = day != null && day >= 1 && day <= 31;
    return {
      bucketKey: `${yy}-${String(monthIdx).padStart(2, "0")}`,
      bucketLabel: `${MONTH_NAMES[monthIdx]} ${yy}`,
      sort: yy * 10000 + monthIdx * 100 + (hasDay ? day : 0),
      tileTop: MONTH_SHORT[monthIdx],
      tileBottom: hasDay ? String(day) : "~",
      eta: hasDay ? `Ships ~ ${day} ${MONTH_SHORT[monthIdx]} ${yy}` : `Expected ${MONTH_NAMES[monthIdx]} ${yy}`,
    };
  }
  const qMatch = lower.match(/q([1-4])/);
  if (qMatch) {
    const q = Number(qMatch[1]);
    const yy = y ?? 2026;
    const am = (q - 1) * 3;
    return {
      bucketKey: `${yy}-Q${q}`, bucketLabel: `Q${q} ${yy}`, sort: yy * 10000 + am * 100 + 50,
      tileTop: `Q${q}`, tileBottom: `'${String(yy).slice(2)}`, eta: `Expected Q${q} ${yy}`,
    };
  }
  if (y != null) {
    return {
      bucketKey: `${y}-13`, bucketLabel: `${y} · window TBD`, sort: y * 10000 + 1300,
      tileTop: "YEAR", tileBottom: String(y).slice(2), eta: `Expected sometime in ${y}`,
    };
  }
  // Unrecognisable free text keeps its own bucket just ahead of TBD (don't merge distinct ETAs).
  return { bucketKey: `zz-${lower}`, bucketLabel: raw, sort: 99999998, tileTop: "PO", tileBottom: "~", eta: raw };
}

// Pre-orders grouped by release window — v8 ProfileCollection PortfolioCalendar.
function PortfolioCalendar({ items }: { items: CollectionItem[] }) {
  const pos = items.filter((i) => i.status === "preorder");

  const grouped: Record<string, { label: string; sort: number; items: { it: CollectionItem; w: PoWindow }[] }> = {};
  pos.forEach((it) => {
    const w = poWindow(it);
    grouped[w.bucketKey] = grouped[w.bucketKey] || { label: w.bucketLabel, sort: w.sort, items: [] };
    grouped[w.bucketKey].items.push({ it, w });
  });
  // v8 :317 — buckets sort chronologically by the numeric key, TBD last.
  const buckets = Object.values(grouped).sort((a, b) => a.sort - b.sort);
  if (buckets.length === 0) return <EmptyNote>No pre-orders on the calendar.</EmptyNote>;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
      {buckets.map((g) => (
        <div key={g.label}>
          {/* Window header */}
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
            <div style={{ background: "var(--grail-gold)", color: "var(--ink)", borderRadius: 7, padding: "4px 11px", fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: 12, letterSpacing: "0.04em", whiteSpace: "nowrap" }}>
              {g.label}
            </div>
            <div style={{ flex: 1, height: 1, background: "var(--border)" }} />
            <span style={{ fontSize: 11, color: "var(--ink-faint)", fontFamily: "var(--font-mono)", whiteSpace: "nowrap" }}>
              {g.items.length} item{g.items.length !== 1 ? "s" : ""}
            </span>
          </div>
          {/* Items in window */}
          <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
            {g.items.map(({ it, w }) => {
              const bigDay = /^\d+$/.test(w.tileBottom);
              // v8 :343 — balance = max(0, (total ?? value) − deposit). All three are
              // owner-only fields; visitors (all null) get no balance line (#29).
              const totalPaise = it.preorder_total ?? it.value;
              const balancePaise = totalPaise != null ? Math.max(0, totalPaise - (it.preorder_deposit || 0)) : null;
              return (
                <div key={it.id} style={{ display: "flex", gap: 12, alignItems: "center", background: "var(--paper-soft)", border: "1px solid var(--border)", borderRadius: 13, padding: 12 }}>
                  {/* Mini window tile */}
                  <div style={{ width: 48, height: 48, borderRadius: 10, flexShrink: 0, overflow: "hidden", border: "1px solid var(--grail-gold)", display: "flex", flexDirection: "column" }}>
                    <div style={{ background: "var(--grail-gold)", textAlign: "center", fontSize: w.tileTop.length > 3 ? 7 : 8, fontWeight: 700, color: "var(--ink)", letterSpacing: "0.06em", padding: "3px 0", lineHeight: 1 }}>
                      {w.tileTop}
                    </div>
                    <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", background: "var(--grail-gold-soft)", fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: bigDay ? 17 : 13, color: "var(--grail-gold-deep)", lineHeight: 1 }}>
                      {w.tileBottom}
                    </div>
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 600, lineHeight: 1.25, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{titleForItem(it)}</div>
                    {/* v8 :372 — where it's on order, falling back to the generic line. */}
                    <div style={{ fontSize: 11.5, color: "var(--ink-faint)", marginTop: 3 }}>{it.preorder_seller || "On order"}</div>
                    <div style={{ fontSize: 11.5, color: "var(--grail-gold-deep)", fontFamily: "var(--font-mono)", marginTop: 2 }}>{w.eta}</div>
                    {balancePaise != null && (
                      <div style={{ fontSize: 11.5, color: "var(--ink-soft)", marginTop: 3 }}>
                        Balance due <b style={{ fontFamily: "var(--font-mono)", color: "var(--stamp-red-ink)" }}>₹{paiseToRupees(balancePaise).toLocaleString("en-IN")}</b>
                      </div>
                    )}
                  </div>
                  <Tag kind="po">PO</Tag>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

/* ── Posts tab ──────────────────────────────────────────────────── */
function PostsTab({ posts, profile, isOwn }: { posts: RawPost[] | null; profile: ProfileUser; isOwn: boolean }) {
  // QA #19's Posts privacy switch now lives in the collection "…" menu (v9 has no
  // per-tab eye button); the server still enforces it in GET /users/{h}/posts.
  void profile;
  if (posts === null) return <SkeletonRows />;

  if (posts.length === 0) {
    // v8 :388 — exact copy.
    return (
      <EmptyNote>{isOwn ? "You haven't posted yet. Tap + to showcase a piece." : "No posts yet."}</EmptyNote>
    );
  }
  // The per-user posts endpoint omits author fields; the author is this profile.
  // PostCard routes type "iso" to ISOCard itself (v8 renders ISOCard vs PostCard here).
  const enriched: ApiPost[] = posts.map((p) => ({
    id: p.id,
    user_id: profile.id,
    handle: profile.handle,
    name: profile.name,
    avatar_url: profile.avatar_url,
    type: p.type,
    title: p.title ?? undefined,
    body: p.body,
    images: p.images,
    category: p.category,
    community_id: p.community_id ?? null,
    review_rating: p.review_rating ?? null,
    poll_options: p.poll_options ?? null,
    my_poll_vote: p.my_poll_vote ?? null,
    badge: p.badge ?? null,
    likers: p.likers,
    is_liked: p.is_liked,
    is_saved: p.is_saved,
    is_following: p.is_following,
    is_official: p.is_official,
    iso_item: p.iso_item ?? null,
    iso_budget: p.iso_budget ?? null,
    iso_cond: p.iso_cond ?? null,
    iso_city: p.iso_city ?? null,
    ref_sku: p.ref_sku ?? null,
    ref_sku_title: p.ref_sku_title ?? null,
    ref_sku_brand: p.ref_sku_brand ?? null,
    community_name: p.community_name ?? null,
    ref_listing: p.ref_listing ?? null,
    share_card: p.share_card ?? null,
    likes_count: p.likes_count,
    comments_count: p.comments_count,
    saves_count: p.saves_count,
    created_at: p.created_at,
  }));
  return (
    <>
      <div style={{ margin: "0 -16px" }}>
        {/* Share-to-Feed posts (ref_listing set) render the v8 listing-share card. */}
        {enriched.map((p) => p.ref_listing
          ? <SharedListingCard key={p.id} post={p} />
          : <PostCard key={p.id} post={p} />)}
      </div>
    </>
  );
}

/* ── Shared skeleton ────────────────────────────────────────────── */
function SkeletonRows() {
  return (
    <div className="space-y-3">
      {Array.from({ length: 3 }).map((_, i) => (
        <div key={i} className="p-4 rounded-xl border border-[var(--border)] space-y-2 animate-pulse">
          <div className="h-3.5 w-3/4 rounded bg-[var(--bone)]" />
          <div className="h-3.5 w-1/2 rounded bg-[var(--bone)]" />
        </div>
      ))}
    </div>
  );
}
