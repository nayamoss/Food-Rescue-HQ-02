"use client";
import { useMutation, useQuery } from "convex/react";
import { useParams, useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { Button, Card, DatePicker, ErrorLine, Field, IconButton, InlineConfirm, Stepper, TextInput } from "@/components/ui";
import { errorText } from "@/lib/errors";

type Item = { item: string; ordered: number };

export default function EventDetail() {
  const { id } = useParams<{ id: string }>();
  const isNew = id === "new";
  const router = useRouter();
  const event = useQuery(api.events.get, isNew ? "skip" : { id: id as Id<"events"> });
  const mine = useQuery(api.orgs.mine);
  const view = useQuery(api.rescues.active);
  const create = useMutation(api.events.create);
  const update = useMutation(api.events.update);
  const remove = useMutation(api.events.remove);
  const start = useMutation(api.rescues.start);
  const [name, setName] = useState("");
  const [venue, setVenue] = useState("");
  const [date, setDate] = useState(() => new Date().toLocaleDateString("en-CA"));
  const [minutes, setMinutes] = useState(45);
  const [items, setItems] = useState<Item[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (event && !loaded) { setName(event.name); setVenue(event.venue); setDate(event.date); setMinutes(event.goodForMinutes); setItems(event.items); setLoaded(true); }
    if (isNew && mine?.org && !loaded) { setMinutes(mine.org.defaultGoodForMinutes); setLoaded(true); }
  }, [event, isNew, mine, loaded]);
  const values = { name, venue, date, goodForMinutes: minutes, items: items.filter((i) => i.item.trim()) };
  const dirty = isNew || (event ? JSON.stringify(values) !== JSON.stringify({ name: event.name, venue: event.venue, date: event.date, goodForMinutes: event.goodForMinutes, items: event.items }) : false);
  const running = view?.rescue.open ? view : null;
  const save = async () => {
    setError(null);
    try {
      if (isNew) { const newId = await create(values); router.replace(`/events/${newId}`); }
      else await update({ id: id as Id<"events">, ...values });
    } catch (e) { setError(errorText(e)); }
  };
  const startRescue = async () => {
    setError(null);
    try { await start({ eventId: id as Id<"events"> }); router.push("/rescue"); } catch (e) { setError(errorText(e)); }
  };
  if (!isNew && event === undefined) return <p className="py-10 text-center text-muted">Loading…</p>;
  return (
    <div className="flex flex-col gap-4">
      {!isNew ? (
        running ? (
          <Card className="flex flex-col gap-3 bg-accent-soft">
            <p>{running.event._id === id ? "A rescue is running for this event." : "Another rescue is running. Finish it first."}</p>
            <Button variant="secondary" onClick={() => router.push("/rescue")}>Open the rescue</Button>
          </Card>
        ) : <Button size="lg" full onClick={startRescue} disabled={dirty}>Start rescue</Button>
      ) : null}
      <Card className="flex flex-col gap-5">
        <Field label="Event name">{(fid) => <TextInput id={fid} value={name} onChange={(e) => setName(e.target.value)} placeholder="Tech conference lunch" maxLength={120} />}</Field>
        <Field label="Where">{(fid) => <TextInput id={fid} value={venue} onChange={(e) => setVenue(e.target.value)} placeholder="Main hall" maxLength={120} />}</Field>
        <div className="flex flex-col gap-1.5"><span className="text-sm font-semibold">Date</span><DatePicker value={date} onChange={setDate} /></div>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold">How long the food stays safe (minutes)</span>
          <Stepper label="minutes" value={minutes} onChange={setMinutes} min={15} max={480} step={15} />
        </div>
        <div className="flex flex-col gap-2">
          <span className="text-sm font-semibold">Food ordered (optional)</span>
          {items.map((it, i) => (
            <div key={i} className="flex flex-col gap-2 rounded-[8px] bg-field p-3">
              <div className="flex items-center gap-2">
                <TextInput aria-label="Food name" value={it.item} onChange={(e) => setItems(items.map((x, j) => j === i ? { ...x, item: e.target.value } : x))} placeholder="Tacos" className="bg-white" />
                <IconButton label={`Remove ${it.item || "item"}`} icon={<Trash2 size={18} />} onClick={() => setItems(items.filter((_, j) => j !== i))} />
              </div>
              <Stepper label={`${it.item || "item"} ordered`} value={it.ordered} onChange={(n) => setItems(items.map((x, j) => j === i ? { ...x, ordered: n } : x))} min={1} step={10} />
            </div>
          ))}
          <Button variant="ghost" icon={<Plus size={18} />} className="self-start" onClick={() => setItems([...items, { item: "", ordered: 100 }])}>Add food</Button>
        </div>
        <ErrorLine text={error} />
        <div className="flex flex-wrap gap-2">
          <Button onClick={save} disabled={!dirty || !name.trim() || !venue.trim()}>{isNew ? "Add event" : "Save"}</Button>
          {!isNew && !confirming ? <Button variant="ghost" onClick={() => setConfirming(true)}>Remove</Button> : null}
        </div>
        {confirming ? <InlineConfirm question={`Remove ${event?.name}?`} confirmLabel="Yes, remove"
          onCancel={() => setConfirming(false)}
          onConfirm={async () => { try { await remove({ id: id as Id<"events"> }); router.replace("/events"); } catch (e) { setError(errorText(e)); setConfirming(false); } }} /> : null}
      </Card>
    </div>
  );
}
