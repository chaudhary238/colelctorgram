"use client";

import { cdnImg, cdnSrcSet, SIZES } from "@/lib/cdn";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Calendar, SlidersHorizontal, Plus, MapPin, Search, X } from "lucide-react";
import { api } from "@/lib/api";
import { usePullRefresh } from "@/lib/pullRefresh";
import { ApiEvent, EventCard } from "@/components/cards";
import { Segmented, SectionLabel, EmptyNote, Tag, ProductPhoto, Badge } from "@/components/ui";
import { FilterSheet, AppliedFilterTags, fsActiveCount, CAT_FILTER_OPTS, type FsField, type FsValues } from "@/components/FilterSheet";
import { useUser } from "@/lib/auth-context";
import { fmtEventWhen } from "./_date";

// v9 EventsView: the shared filter sheet — RSVP, Price, Category, all multi-select
// (picking both Free and Paid = any). Full category names, as in v9 CAT_FILTER_OPTS.
const EV_DEF: FsValues = { rsvp: [], price: [], cats: [] };
const EV_FIELDS: FsField[] = [
  { id: "rsvp", label: "RSVP", type: "multi", options: [{ id: "going", label: "Going" }, { id: "interested", label: "Interested" }] },
  { id: "price", label: "Price", type: "multi", options: [{ id: "free", label: "Free" }, { id: "paid", label: "Paid" }] },
  { id: "cats", label: "Category", type: "multi", options: CAT_FILTER_OPTS },
];

/* v8 shared.jsx IconLabel — rose-tint icon box beside a mono micro-label. */
function IconLabel({ icon: Icon, children, style }: { icon: React.ComponentType<{ size?: number; strokeWidth?: number; style?: React.CSSProperties }>; children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 7, ...style }}>
      <div style={{
        width: 26, height: 26, borderRadius: 8,
        background: "var(--rose-tint-bg)", border: "1px solid var(--rose-tint-border)",
        display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
      }}>
        <Icon size={14} strokeWidth={2} style={{ color: "var(--rose-tint-text)" }} />
      </div>
      <span style={{
        fontFamily: "var(--font-mono)", fontSize: 11, letterSpacing: "0.11em",
        textTransform: "uppercase", fontWeight: 700, color: "var(--slate-500)",
      }}>{children}</span>
    </div>
  );
}

// v4 EventsView tabs: Upcoming · Going · Past · My Events.
const TABS = [
  { id: "upcoming", label: "Upcoming" },
  { id: "going", label: "Going" },
  { id: "past", label: "Past" },
  { id: "hosting", label: "My Events" },
] as const;

type TabId = (typeof TABS)[number]["id"];

export default function EventsPage() {
  const { user } = useUser();
  const [tab, setTab] = useState<TabId>("upcoming");
  const [events, setEvents] = useState<ApiEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [mine, setMine] = useState<ApiEvent[] | null>(null);
  const [mineLoading, setMineLoading] = useState(false);
  const [q, setQ] = useState("");
  const [ef, setEf] = useState<FsValues>(EV_DEF);
  const [sheet, setSheet] = useState<string | null>(null); // null | "all" | a field id

  // Public (active) events — split into upcoming / past client-side, as the design does.
  // upcoming=false: this page owns the Past tab, so it wants the full set (the
  // API now defaults to upcoming-only for every other consumer, e.g. the rail).
  useEffect(() => {
    api.get<ApiEvent[]>("/events?limit=50&upcoming=false")
      .then((data) => setEvents(data ?? []))
      .catch(console.error)
      .finally(() => setLoading(false));
  }, []);

  const version = usePullRefresh(async () => {
    const [all, own] = await Promise.all([
      api.get<ApiEvent[]>("/events?limit=50&upcoming=false"),
      mine === null ? null : api.get<ApiEvent[]>("/events?scope=mine&limit=50"),
    ]);
    setEvents(all ?? []);
    if (own) setMine(own);
  });

  // "My Events" (hosting) — the caller's own events in any status. Loaded from the tab
  // handler on first open (not an effect, to avoid synchronous setState-in-effect).
  const openTab = (v: TabId) => {
    setTab(v);
    setEf(EV_DEF); // v9: filters reset on tab change
    if (v === "hosting" && mine === null && !mineLoading) {
      setMineLoading(true);
      api.get<ApiEvent[]>("/events?scope=mine&limit=50")
        .then((data) => setMine(data ?? []))
        .catch(() => setMine([]))
        .finally(() => setMineLoading(false));
    }
  };
  const openSheet = () => setSheet("all");

  const [now] = useState(() => Date.now());   // stable "now" for the upcoming/past split
  const myCity = (user?.city ?? "").toLowerCase();

  // v4 search (title / city) + multi-category filter.
  const qMatch = (e: ApiEvent) =>
    !q || e.title.toLowerCase().includes(q.toLowerCase()) || (e.city ?? "").toLowerCase().includes(q.toLowerCase());
  // "Free" mirrors how events/[id] derives priceLabel: paid ⇔ is_free === false
  // AND price > 0; anything else displays (and filters) as free.
  const isFreeEvent = (e: ApiEvent) => !(e.is_free === false && (e.price ?? 0) > 0);
  const evMatch = (f: FsValues) => (e: ApiEvent) => {
    const price = f.price as string[], rsvp = f.rsvp as string[], cats = f.cats as string[];
    return (price.length === 0 || price.includes(isFreeEvent(e) ? "free" : "paid"))
      && (rsvp.length === 0 || (!!e.my_rsvp && rsvp.includes(e.my_rsvp)))
      && (cats.length === 0 || e.categories.some((c) => cats.includes(c)));
  };
  const fMatch = evMatch(ef);
  const activeFilterCount = fsActiveCount(EV_FIELDS, ef, EV_DEF);

  const past = events.filter((e) => new Date(e.starts_at).getTime() < now);

  // Upcoming sorted so the viewer's own city comes first (city-aware sort).
  const upcoming = events
    .filter((e) => new Date(e.starts_at).getTime() >= now)
    .sort((a, b) => {
      const ac = a.city?.toLowerCase() === myCity ? 0 : 1;
      const bc = b.city?.toLowerCase() === myCity ? 0 : 1;
      return ac - bc;
    });
  // "Going" = anything the viewer RSVP'd to (going or interested), past or future.
  const goingList = events.filter((e) => e.my_rsvp);

  // v8 — price/RSVP filters apply to Upcoming and Past; the Going tab stays search-only.
  const filteredUpcoming = upcoming.filter((e) => qMatch(e) && fMatch(e));
  const filteredPast = past.filter((e) => qMatch(e) && fMatch(e));
  const filteredGoing = goingList.filter(qMatch);

  const cityCount = myCity ? upcoming.filter((e) => e.city?.toLowerCase() === myCity).length : 0;
  const featured = filteredUpcoming[0];

  return (
    <div className="w-full max-w-[680px] flex flex-col">
      <div className="sticky top-0 z-10 bg-[var(--paper)] border-b border-[var(--slate-200)]" style={{ padding: "12px 16px 10px" }}>
        {/* v9 (founder 2026-12-17): Events is a bottom-bar tab root again — the mobile
            AppBar carries the "Events" title and the red + (List an event), so the back
            header is gone. Desktop has no AppBar: title here, desktop only (db pattern). */}
        <div className="hidden lg:block" style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 21, letterSpacing: "-0.03em", marginBottom: 10 }}>
          Events
        </div>
        {/* row 1: search (v8 EventsView metrics) */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
          {/* v8 Sep-20 — minWidth 0 on the CONTAINER too: a flex child's min-width
              defaults to its content, so the field couldn't shrink and the row
              overflowed at narrow widths. */}
          <div style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 8, height: 40, padding: "0 12px", borderRadius: 12, border: "1px solid var(--slate-200)", background: "var(--card-surface)", boxShadow: "0 1px 4px rgba(0,0,0,0.04)" }}>
            <Search size={16} style={{ color: "var(--slate-400)", flexShrink: 0 }} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search events…" style={{ flex: 1, minWidth: 0, border: "none", background: "transparent", outline: "none", fontFamily: "var(--font-body)", fontSize: 14, color: "var(--ink)" }} />
            {q && <button onClick={() => setQ("")} style={{ background: "none", border: "none", padding: 2, cursor: "pointer", color: "var(--slate-400)", display: "flex" }}><X size={14} strokeWidth={2} /></button>}
            {/* v8 EventsView:76 — filter trigger lives INSIDE the search field (market/db pattern). */}
            <button type="button" onClick={openSheet} aria-label={`Filters${activeFilterCount ? ` · ${activeFilterCount} active` : ""}`} style={{
              display: "flex", alignItems: "center", gap: 4, flexShrink: 0, padding: 0,
              background: "none", border: "none", cursor: "pointer",
              color: activeFilterCount ? "var(--stamp-red-ink)" : "var(--ink-mute)",
            }}>
              <SlidersHorizontal size={17} strokeWidth={2} />
              {activeFilterCount > 0 && <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, fontWeight: 700 }}>{activeFilterCount}</span>}
            </button>
          </div>
          {/* v9 [12]: the "List an event" button beside search is gone (the AppBar's red +
              does it on mobile). Desktop has no AppBar, so it keeps a compact red +. */}
          <Link href="/events/new" aria-label="List an event" className="hidden lg:flex" style={{ alignItems: "center", justifyContent: "center", width: 40, height: 40, borderRadius: 12, background: "var(--stamp-red)", color: "#fff", flexShrink: 0, boxShadow: "0 2px 8px rgba(199,42,42,0.28)" }}>
            <Plus size={20} strokeWidth={2.4} />
          </Link>
        </div>
        {/* row 2: tabs */}
        <Segmented options={TABS as unknown as { id: string; label: string }[]} value={tab} onChange={(v) => openTab(v as TabId)} />
        {/* row 3 (v9): applied filters as removable red tags; tap one to reopen it. */}
        {(tab === "upcoming" || tab === "past") && (
          <AppliedFilterTags fields={EV_FIELDS} value={ef} defaults={EV_DEF} onChange={setEf} onOpen={setSheet} style={{ marginTop: 10, paddingBottom: 2 }} />
        )}
      </div>

      {loading && tab !== "hosting" ? (
        <div style={{ padding: "14px 20px", display: "flex", flexDirection: "column", gap: 11 }}>
          <div style={{ height: 200, borderRadius: 16, background: "var(--bone)" }} />
          {Array.from({ length: 2 }).map((_, i) => <div key={i} style={{ height: 96, borderRadius: 14, background: "var(--bone)" }} />)}
        </div>
      ) : tab === "upcoming" ? (
        <>
          {featured && (
            <div style={{ padding: "14px 20px 0" }}>
              <SectionLabel>{q ? `Results for "${q}"` : cityCount > 0 ? `Next up in ${user?.city}` : "Next up"}</SectionLabel>
              <Link href={`/events/${featured.id}`} style={{ display: "block", textDecoration: "none", marginTop: 10, borderRadius: 16, overflow: "hidden", background: "var(--ink)", position: "relative" }}>
                {featured.cover_image_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={cdnImg(featured.cover_image_url, 960)} srcSet={cdnSrcSet(featured.cover_image_url)} sizes={SIZES.hero} alt="" style={{ display: "block", width: "100%", aspectRatio: "2/1", objectFit: "cover" }} />
                ) : (
                  <ProductPhoto tone={featured.community?.tone ?? "plum"} ratio="2/1" rounded={0} />
                )}
                <div style={{ position: "absolute", inset: 0, background: "linear-gradient(180deg, transparent 30%, rgba(20,17,15,0.88) 100%)" }} />
                {/* v8 — no mode Tag overlay; the subtitle reads "{when} · {city}". */}
                <div style={{ position: "absolute", bottom: 12, left: 14, right: 14, color: "var(--paper)" }}>
                  <div style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 22, letterSpacing: "-0.02em", lineHeight: 1.1 }}>{featured.title}</div>
                  <div style={{ fontSize: 13, color: "rgba(244,239,230,0.85)", marginTop: 4, display: "flex", alignItems: "center", gap: 6 }}>
                    <Calendar size={14} strokeWidth={2} />
                    {featuredWhen(featured)}
                  </div>
                </div>
              </Link>
            </div>
          )}

          {user?.city && !q && cityCount === 0 && (
            <div style={{ margin: "14px 20px 0", display: "flex", gap: 10, alignItems: "flex-start", padding: "12px 14px", background: "var(--slate-100)", border: "1px solid var(--slate-200)", borderRadius: 13 }}>
              <MapPin size={16} style={{ color: "var(--ink-faint)", flexShrink: 0, marginTop: 1 }} />
              <span style={{ fontSize: 12.5, color: "var(--ink-soft)", lineHeight: 1.5 }}>
                No events in <b>{user.city}</b> yet — showing events from nearby cities.{" "}
                <Link href="/events/new" style={{ color: "var(--stamp-red-ink)", fontWeight: 600, textDecoration: "none" }}>List one →</Link>
              </span>
            </div>
          )}

          <div style={{ padding: "20px 20px 0" }}>
            {/* v8 — the "All upcoming" icon-label renders only when there's more than one result */}
            {filteredUpcoming.length > 1 && <IconLabel icon={Calendar} style={{ marginBottom: 10 }}>All upcoming</IconLabel>}
            <div key={version} style={{ display: "flex", flexDirection: "column", gap: 11, marginTop: 10 }}>
              {filteredUpcoming.slice(1).map((ev) => <EventCard key={ev.id} event={ev} />)}
              {filteredUpcoming.length === 0 && (
                <EmptyNote>{q ? `No events match "${q}".` : "No upcoming events for now."}</EmptyNote>
              )}
            </div>
          </div>

          <div style={{ padding: "12px 20px 28px", textAlign: "center", fontSize: 11.5, color: "var(--ink-faint)" }}>
            Events are reviewed by Scorred before going live.
          </div>
        </>
      ) : tab === "going" ? (
        <div style={{ padding: "16px 20px 28px" }}>
          <div key={version} style={{ display: "flex", flexDirection: "column", gap: 11 }}>
            {filteredGoing.map((ev) => <EventCard key={ev.id} event={ev} />)}
            {filteredGoing.length === 0 && (
              <EmptyNote>{q ? "No events match your search." : "You haven’t RSVP’d to any events yet."}</EmptyNote>
            )}
          </div>
        </div>
      ) : tab === "past" ? (
        <div style={{ padding: "16px 20px 28px" }}>
          <div key={version} style={{ display: "flex", flexDirection: "column", gap: 11 }}>
            {filteredPast.map((ev) => <EventCard key={ev.id} event={ev} />)}
            {/* v8 EventsView:128 — the past tab's search-empty copy is its own string. */}
            {filteredPast.length === 0 && (
              <EmptyNote>{q ? "No events match your search." : activeFilterCount ? "No past events match these filters." : "No past events yet."}</EmptyNote>
            )}
          </div>
        </div>
      ) : (
        // My Events (hosting)
        <div style={{ padding: "16px 20px 28px" }}>
          {/* v8 EventsView:154-161 — full-width red "List an event" leads the tab.
              (Founder 2026-09-20: v8 wins — reverses the QA 2026-09-13 removal.) */}
          <Link
            href="/events/new"
            style={{
              display: "flex", alignItems: "center", justifyContent: "center", gap: 8, width: "100%", height: 46,
              borderRadius: 14, background: "var(--stamp-red)", color: "#fff", border: "none", whiteSpace: "nowrap",
              textDecoration: "none", fontFamily: "var(--font-body)", fontWeight: 700, fontSize: 14.5, marginBottom: 16,
            }}
          >
            <Plus size={18} />List an event
          </Link>
          {mineLoading && mine === null ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 11 }}>
              {Array.from({ length: 2 }).map((_, i) => <div key={i} style={{ height: 96, borderRadius: 16, background: "var(--bone)" }} />)}
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 11 }}>
              {/* v8 EventsView:163-169 (Sep-13) — hosted rows are the SHARED EventCard with a
                  status overlay pinned top-right, not a bespoke manage row. */}
              {(mine ?? []).map((ev) => {
                const pending = ev.status === "pending_approval";
                const cancelled = ev.status === "cancelled" || ev.status === "rejected";
                return (
                  <div key={ev.id} style={{ position: "relative" }}>
                    <EventCard event={ev} />
                    {/* v8 Sep-13 nav change — approved hosted rows open the DETAIL page (it
                        carries the host "Manage your event" affordance); only PENDING rows
                        go straight to manage. EventCard always links to detail, so pending
                        gets a full-cover Link overlay retargeting the tap. */}
                    {pending && (
                      <Link href={`/events/${ev.id}/manage`} aria-label={`Manage ${ev.title}`} style={{ position: "absolute", inset: 0, borderRadius: 16 }} />
                    )}
                    <div style={{ position: "absolute", top: 10, right: 10, pointerEvents: "none" }}>
                      {pending ? (
                        <Tag kind="po">Pending approval</Tag>
                      ) : cancelled ? (
                        // ⚖ ours — v8 doesn't model cancelled/rejected hosted rows; keep the QA tags.
                        <Tag kind="default">{ev.status === "rejected" ? "Not approved" : "Cancelled"}</Tag>
                      ) : (
                        <Badge variant="secondary">Hosting</Badge>
                      )}
                    </div>
                  </div>
                );
              })}
              {(mine ?? []).length === 0 && <EmptyNote>You&rsquo;re not hosting any events yet. Tap &ldquo;List an event&rdquo;.</EmptyNote>}
            </div>
          )}
        </div>
      )}

      {/* v9 shared filter sheet; live count = events on the current tab that match. */}
      {sheet && (
        <FilterSheet
          fields={EV_FIELDS} value={ef} defaults={EV_DEF} focus={sheet}
          countFor={(d) => (tab === "past" ? past : upcoming).filter((e) => qMatch(e) && evMatch(d)(e)).length}
          noun={["event", "events"]}
          onApply={(v) => { setEf(v); setSheet(null); }}
          onClose={() => setSheet(null)}
        />
      )}
    </div>
  );
}

// v8 FeaturedEvent subtitle — "{when} · {city}" where when reads
// "Sat · 24 May · 4:00 – 8:00 pm" (mixed-case month, end-time range when set).
function featuredWhen(ev: ApiEvent): string {
  const when = fmtEventWhen(ev.starts_at, ev.ends_at, { compact: true });
  return ev.city ? `${when} · ${ev.city}` : when;
}
