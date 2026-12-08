"use client";
import Link from "next/link";
import { Plus, Search } from "lucide-react";
import { useState } from "react";
import { EmptyState, inputClass } from "@/components/ui";

// List screen: one toolbar row (search + Add), then one-line rows. Empty state is one sentence plus Add.
export function ListPage<T extends { _id: string }>({ rows, addHref, addLabel, empty, match, row }: {
  rows: T[] | undefined; addHref: string; addLabel: string; empty: string;
  match: (r: T, q: string) => boolean; row: (r: T) => React.ReactNode;
}) {
  const [q, setQ] = useState("");
  const add = <Link href={addHref} className="inline-flex h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-[8px] bg-ink px-4 font-semibold text-white"><Plus size={18} /> {addLabel}</Link>;
  if (rows === undefined) return <div className="flex flex-col gap-2 pt-2">{[0, 1, 2].map((i) => <div key={i} className="h-16 animate-pulse rounded-[12px] bg-card/60" />)}</div>;
  if (!rows.length) return <EmptyState sentence={empty} action={add} />;
  const shown = q.trim() ? rows.filter((r) => match(r, q.trim().toLowerCase())) : rows;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <label className="relative flex-1">
          <span className="sr-only">Search</span>
          <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" className={`${inputClass} bg-card pl-10`} />
        </label>
        {add}
      </div>
      <ul className="flex flex-col gap-2">
        {shown.map((r) => <li key={r._id}>{row(r)}</li>)}
      </ul>
      {!shown.length ? <p className="py-6 text-center text-muted">Nothing matches “{q}”.</p> : null}
    </div>
  );
}

export function Row({ href, children }: { href: string; children: React.ReactNode }) {
  return <Link href={href} className="flex min-h-16 items-center gap-3 rounded-[12px] bg-card px-4 py-3 active:bg-accent-soft">{children}</Link>;
}
