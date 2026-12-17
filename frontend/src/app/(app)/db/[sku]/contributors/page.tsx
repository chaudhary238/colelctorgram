"use client";

/** v9 Contributors screen — everyone who built this database entry (design_v9 DbContributorsList). */

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { api } from "@/lib/api";
import { DetailHeader } from "@/components/DetailHeader";
import { Avatar, SealMark } from "@/components/ui";
import { timeAgo } from "@/lib/utils";

interface Person { handle: string; name: string; avatar_url: string | null }
interface Data { added_by: Person | null; contributions: (Person & { what: string; at: string })[] }

export default function ContributorsPage() {
  const { sku } = useParams<{ sku: string }>();
  const [title, setTitle] = useState("");
  const [d, setD] = useState<Data | null>(null);
  useEffect(() => {
    api.get<{ title: string }>(`/catalogue/${encodeURIComponent(sku)}`).then((e) => setTitle(e?.title ?? "")).catch(() => {});
    api.get<Data>(`/catalogue/${encodeURIComponent(sku)}/contributors`).then(setD).catch(() => setD({ added_by: null, contributions: [] }));
  }, [sku]);
  const rows = d ? [{ p: d.added_by, what: "Created this entry", at: null as string | null, creator: true },
    ...d.contributions.map((c) => ({ p: c as Person, what: c.what, at: c.at, creator: false }))] : [];
  return (
    <div className="w-full max-w-[680px] flex flex-col">
      <DetailHeader fallback={`/db/${encodeURIComponent(sku)}`} title="Contributors" subtitle={title} />
      <div style={{ padding: "12px 16px 4px", fontSize: 12.5, color: "var(--ink-faint)", lineHeight: 1.5 }}>The collector-built database. Everyone who improved this entry is credited here.</div>
      <div style={{ padding: "4px 0 24px" }}>
        {rows.map((r, i) => {
          const inner = (
            <>
              {r.p ? <Avatar name={r.p.name} photo={r.p.avatar_url} size={40} />
                : <div style={{ width: 40, height: 40, borderRadius: "50%", background: "var(--bone)", display: "flex", alignItems: "center", justifyContent: "center" }}><SealMark size={22} /></div>}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 14, fontWeight: 600, color: "var(--ink)" }}>{r.p ? r.p.name : "Scorred"} <span style={{ fontWeight: 400, color: "var(--ink-faint)", fontSize: 12 }}>{r.p ? `@${r.p.handle}` : ""}</span></div>
                <div style={{ fontSize: 12, color: "var(--ink-mute)", marginTop: 1 }}>{r.what}{r.at ? ` · ${timeAgo(r.at)}` : ""}</div>
              </div>
              {r.creator && <span style={{ fontSize: 10.5, fontWeight: 700, color: "var(--verified-teal)", fontFamily: "var(--font-mono)" }}>CREATOR</span>}
            </>
          );
          const style: React.CSSProperties = { display: "flex", alignItems: "center", gap: 12, width: "100%", padding: "11px 16px", borderBottom: "1px solid var(--border)", textDecoration: "none" };
          return r.p ? <Link key={i} href={`/profile/${r.p.handle}`} style={style}>{inner}</Link> : <div key={i} style={style}>{inner}</div>;
        })}
      </div>
    </div>
  );
}
