"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { cdnImg } from "@/lib/cdn";
import { PageHead, UserLink, dateShort, when } from "../_console";

interface Report {
  on: boolean; demo: boolean; search: boolean; searched: number; payments_on: boolean; today: number; daily_cap: number;
  models_set: { model: string; ready: boolean; resting_min: number }[];
  status: Record<string, number>; avg_seconds: number | null;
  models: { model: string; scans: number; cost_inr: number | null }[];
  users: { user: string; scans: number; cost_inr: number; tokens_left: number | null; paid_inr: number }[]; users_total: number;
  days: { day: string; scans: number; cost_inr: number }[];
  added: number; added_unchanged: number; changed_fields: [string, number][]; brand_scores: { band: string; given: number; changed: number }[];
  orders: number; revenue_inr: number;
  recent: { id: string; user: string; at: string; status: string; photo_url: string; title: string | null; category: string | null; sku: string | null; error: string | null; model: string | null; cost_inr: number | null; confidence: { title: number; brand: number } | null; changed: string[] | null }[];
}
const STATUS: Record<string, [string, string]> = {
  new: ["New item", "ok"], match: ["Already in database", "ok"], unidentified: ["Not identified", "warn"],
  failed: ["Failed", "bad"], processing: ["Running", "warn"],
};
// Text cards: the page is a flex column, which would otherwise squash them above a long table.
const PANEL: React.CSSProperties = { flexShrink: 0, display: "flex", flexDirection: "column", gap: 10 };
const SCROLL: React.CSSProperties = { flexShrink: 0, maxHeight: 420 };
const inr = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const pct = (n: number, of: number) => (of ? `${Math.round((n / of) * 100)}%` : "—");

export default function ScansPage() {
  const [days, setDays] = useState(30);
  const [d, setD] = useState<Report | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let live = true;
    api.get<Report>(`/admin/console/scans?days=${days}`)
      .then((r) => { if (live) { setD(r); setErr(""); } })
      .catch((e) => { if (live) setErr(e instanceof Error ? e.message : "Couldn't load"); });
    return () => { live = false; };
  }, [days]);

  const total = d ? Object.values(d.status).reduce((a, b) => a + b, 0) : 0;
  const found = d ? (d.status.new ?? 0) + (d.status.match ?? 0) : 0;
  const cost = d ? d.models.reduce((a, m) => a + (m.cost_inr ?? 0), 0) : 0;
  const unknown = d?.models.some((m) => m.cost_inr === null);
  return (
    <>
      <PageHead title="AI scans" sub="Photo scans in Add to database: whether it is on, what it costs and how often people correct it. Preview scans are not counted." />
      <div className="fil">{[7, 30, 90].map((n) => <button key={n} className={days === n ? "on" : ""} onClick={() => setDays(n)}>{n} days</button>)}</div>
      {err ? <div className="card"><div className="empty">{err}</div></div> : !d ? <div className="card"><div className="empty">Loading…</div></div> : <>
        <div className="card" style={PANEL}>
          <p>
            <span className={`st st-${d.on ? "ok" : "warn"}`}>{d.demo ? "Demo mode" : d.on ? "Scanning is on" : "Scanning is off: no AI key"}</span>{" "}
            <span className={`st st-${d.payments_on ? "ok" : "warn"}`}>{d.payments_on ? "Buying tokens is on" : "Buying tokens is off"}</span>{" "}
            {d.search && <span className="st st-warn">Google Search step is on</span>}
          </p>
          <p className="mut">Models, in the order they are tried: {d.models_set.map((m) => `${m.model}${!m.ready ? " (no key)" : m.resting_min ? ` (limit reached, back in ${m.resting_min >= 60 ? `${Math.round(m.resting_min / 60)}h` : `${m.resting_min} min`})` : ""}`).join(" → ")}. Today {d.today} of {d.daily_cap} scans allowed.</p>
          <div className="mini">
            {([["Scans", total], ["Identified", pct(found, total)], ["Average time", d.avg_seconds === null ? "—" : `${d.avg_seconds}s`],
              ["AI cost", `${inr(cost)}${unknown ? " +" : ""}`], ["Cost per scan", total && !unknown ? inr(cost / total) : "—"], ["Tokens sold", `${inr(d.revenue_inr)} · ${d.orders}`]] as [string, React.ReactNode][])
              .map(([k, v]) => <div key={k}><b>{v}</b><span>{k}</span></div>)}
          </div>
          <p className="note">Cost is an estimate from list prices at ₹90 per dollar, so it shows what a paid plan would charge even while a free plan covers it.{d.search || d.searched ? ` ${d.searched} of these scans also used Google Search, which is billed separately and is not included; see AI Studio.` : ""}{unknown ? " A model without a price on file is not included." : ""}</p>
        </div>
        {d.models.length > 0 && (
          <div className="card" style={{ flexShrink: 0 }}>
            <div className="mono">Cost by model</div>
            <table className="t">
              <thead><tr><th>Model</th><th className="r">Answers</th><th className="r">Cost</th><th className="r">Each</th></tr></thead>
              <tbody>{d.models.map((m) => (
                <tr key={m.model}><td>{m.model}</td><td className="r">{m.scans}</td>
                  <td className="r">{m.cost_inr === null ? "No price on file" : inr(m.cost_inr)}</td><td className="r">{m.cost_inr === null ? "—" : inr(m.cost_inr / m.scans)}</td></tr>
              ))}</tbody>
            </table>
          </div>
        )}
        {d.users.length > 0 && (
          <div className="card" style={SCROLL}>
            <div className="mono">Cost by user{d.users_total > d.users.length ? ` · top ${d.users.length} of ${d.users_total}` : ""}</div>
            <table className="t">
              <thead><tr><th>User</th><th className="r">Scans</th><th className="r">AI cost</th><th className="r">Paid us</th><th className="r">Tokens left</th></tr></thead>
              <tbody>{d.users.map((u) => (
                <tr key={u.user}><td><UserLink handle={u.user} /></td><td className="r">{u.scans}</td><td className="r">{inr(u.cost_inr)}</td>
                  <td className="r">{inr(u.paid_inr)}</td><td className="r">{u.tokens_left ?? "—"}</td></tr>
              ))}</tbody>
            </table>
          </div>
        )}
        {d.days.length > 0 && (
          <div className="card" style={SCROLL}>
            <div className="mono">Cost by day</div>
            <table className="t">
              <thead><tr><th>Day</th><th className="r">Scans</th><th className="r">AI cost</th></tr></thead>
              <tbody>{d.days.map((x) => <tr key={x.day}><td>{dateShort(x.day)}</td><td className="r">{x.scans}</td><td className="r">{inr(x.cost_inr)}</td></tr>)}</tbody>
            </table>
          </div>
        )}
        <div className="card" style={PANEL}>
          <div className="mono">Accuracy in real use</div>
          {!d.added ? <p className="mut">No scan has been added to the database yet.</p> : <>
            <p><b>{pct(d.added_unchanged, d.added)}</b> of {d.added} added entries kept every answer the AI gave.</p>
            {d.brand_scores.some((b) => b.given) && <p className="mut">Brand wrong, by the AI&rsquo;s own score: {d.brand_scores.filter((b) => b.given).map((b) => `${b.band}: ${b.changed} of ${b.given}`).join(" · ")}</p>}
            {d.changed_fields.length > 0 && <p className="mut">Corrected most: {d.changed_fields.map(([f, n]) => `${f} (${n})`).join(", ")}</p>}
          </>}
        </div>
        <div className="card" style={{ flexShrink: 0 }}>
          <div className="mono">Latest scans</div>
          {!d.recent.length ? <div className="empty">No scans yet.</div> : (
            <table className="t">
              <thead><tr><th>Photo</th><th>Result</th><th>User</th><th>When</th><th>Corrected</th><th>Model</th><th className="r">Cost</th></tr></thead>
              <tbody>{d.recent.map((s) => (
                <tr key={s.id}>
                  <td><a href={s.photo_url} target="_blank" rel="noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={cdnImg(s.photo_url, 128)} alt="" loading="lazy" style={{ width: 44, height: 44, objectFit: "cover", borderRadius: 8, display: "block" }} />
                  </a></td>
                  <td><span className={`st st-${STATUS[s.status]?.[1] ?? "warn"}`}>{STATUS[s.status]?.[0] ?? s.status}</span>
                    <div>{s.sku ? <a href={`/db/${encodeURIComponent(s.sku)}`} target="_blank" rel="noreferrer">{s.title ?? s.sku}</a> : s.title}</div>
                    {s.confidence && <div className="mut">Sure of title {s.confidence.title}, brand {s.confidence.brand}</div>}
                    {s.error && <div className="mut">{s.error}</div>}</td>
                  <td><UserLink handle={s.user} /></td>
                  <td className="nw">{when(s.at)}</td>
                  <td>{s.changed === null ? <span className="mut">—</span> : s.changed.length ? s.changed.join(", ") : "Nothing"}</td>
                  <td className="mut">{s.model ?? "—"}</td>
                  <td className="r">{s.cost_inr === null ? "—" : inr(s.cost_inr)}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </div>
      </>}
    </>
  );
}
