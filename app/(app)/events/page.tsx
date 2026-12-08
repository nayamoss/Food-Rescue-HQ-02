"use client";
import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { ListPage, Row } from "@/components/ListPage";
import { niceDate } from "@/components/ui";

export default function EventsPage() {
  const events = useQuery(api.events.list);
  return (
    <ListPage rows={events} addHref="/events/new" addLabel="Add event" empty="Add your first event."
      match={(e, q) => `${e.name} ${e.venue}`.toLowerCase().includes(q)}
      row={(e) => (
        <Row href={`/events/${e._id}`}>
          <span className="min-w-0 flex-1 truncate font-semibold">{e.name}</span>
          <span className="truncate text-muted">{e.venue}</span>
          <span className="shrink-0 text-sm text-muted">{niceDate(e.date)}</span>
        </Row>
      )} />
  );
}
