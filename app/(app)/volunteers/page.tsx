"use client";
import { useData } from "@/lib/api";
import type { VolunteerRow } from "@/lib/types";
import { ListPage, Row } from "@/components/ListPage";
import { Avatar } from "@/components/ui";

export default function VolunteersPage() {
  const vols = useData<VolunteerRow[]>("volunteers").data;
  return (
    <ListPage rows={vols} addHref="/volunteers/new" addLabel="Add volunteer" empty="Add the people who can carry food."
      match={(v, q) => v.name.toLowerCase().includes(q)}
      row={(v) => (
        <Row href={`/volunteers/${v._id}`}>
          <Avatar name={v.name} />
          <span className="min-w-0 flex-1 truncate font-semibold">{v.name}</span>
          <span className={`shrink-0 text-sm ${v.phoneSet ? "text-muted" : "text-[#b03c0e]"}`}>{v.phoneSet ? `••${v.phoneLast4}` : "No phone"}</span>
          <span className="shrink-0 text-sm text-muted">{v.optedIn ? "Can be asked" : "Paused"}</span>
        </Row>
      )} />
  );
}
