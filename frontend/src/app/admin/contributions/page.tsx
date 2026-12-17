"use client";

/** v9 database contributions — accept writes a field value onto the entry and pays the
    contributor (+10, +15 on a reviewed entry, +5 confirmed report); reject explains why. */

import { KV, Queue, UserLink, age, type QItem } from "../_console";

export default function ContributionsQueue() {
  return (
    <Queue
      kind="contributions"
      title="Contributions"
      sub="Collectors' fixes, details, photos and reports on database entries. XP and credit land only when you accept."
      row={(d) => <><b>{String(d.kind_label)}</b><span>{String(d.title)} · @{String(d.handle)}</span></>}
      filters={["All", "Details", "Photos", "Reports"]}
      filterFn={(d, f) => f === "Details" ? ["field", "fix", "info"].includes(String(d.kind))
        : f === "Photos" ? d.kind === "photos" : ["duplicate", "problem", "removal"].includes(String(d.kind))}
      sla={() => 72}
      nameOf={(d) => String(d.title)}
      targetOf={(d) => (d.handle ? String(d.handle) : null)}
      detail={(d: QItem) => {
        const photos = (d.photos as string[]) ?? [];
        return <>
          <h2>{String(d.kind_label)}</h2>
          <KV rows={[
            ["Entry", <a key="e" href={`/db/${encodeURIComponent(String(d.sku))}`} target="_blank" rel="noreferrer">{String(d.title)}</a>],
            ["Brand · category", `${String(d.brand ?? "—")} · ${String(d.category)}`],
            ...(d.field ? [["Detail", String(d.field)], ["Currently", String(d.current ?? "—")], ["Proposed", <b key="v">{String(d.value ?? "—")}</b>]] as [string, React.ReactNode][] : []),
            ["From", <><UserLink handle={String(d.handle)} /> · {age(d.age_h)}</>],
          ]} />
          {d.note ? <div className="blk"><div className="mono">Note</div><p style={{ whiteSpace: "pre-wrap" }}>{String(d.note)}</p></div> : null}
          {photos.length > 0 && <div className="photos">{photos.map((u) => (
            <a key={u} href={u} target="_blank" rel="noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element -- R2 photos, admin-only thumbnails */}
              <img className="ph" src={u} alt="" />
            </a>
          ))}</div>}
        </>;
      }}
      actions={() => [
        { key: "accept", label: "Accept", variant: "p" },
        { key: "reject", label: "Reject", variant: "d" as const },
      ]}
    />
  );
}
