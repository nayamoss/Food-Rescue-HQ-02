"use client";
import { useData } from "@/lib/api";
import type { PlaceRow } from "@/lib/types";
import { ListPage, Row } from "@/components/ListPage";

const TYPE = { shelter: "Shelter", kitchen: "Kitchen", "food bank": "Food bank" } as const;

export default function NonprofitsPage() {
  const places = useData<PlaceRow[]>("places").data;
  return (
    <ListPage rows={places} addHref="/nonprofits/new" addLabel="Add nonprofit" empty="Add the nonprofits near you that take food."
      match={(p, q) => p.name.toLowerCase().includes(q)}
      row={(p) => (
        <Row href={`/nonprofits/${p._id}`}>
          <span className="min-w-0 flex-1 truncate font-semibold">{p.name}</span>
          <span className="shrink-0 text-sm text-muted">{TYPE[p.type]}</span>
          <span className="shrink-0 text-sm text-muted">{p.distanceMiles} mi</span>
          <span className={`shrink-0 text-sm ${p.phoneSet ? "text-muted" : "text-[#b03c0e]"}`}>{p.phoneSet ? `••${p.phoneLast4}` : "No phone"}</span>
        </Row>
      )} />
  );
}
