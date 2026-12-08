"use client";
import Link from "next/link";
import { Camera, ChevronUp, Images, Loader2, Mic, Plus, Send, Square, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { send, useData } from "@/lib/api";
import type { ActiveView, EventRow } from "@/lib/types";
import { Avatar, Button, Card, EmptyState, ErrorLine, Sheet, StatusDot, Stepper, TextInput, niceDate } from "@/components/ui";
import { errorText } from "@/lib/errors";
import { canRecord, shrinkPhoto, startRecording } from "./media";

type View = ActiveView;
type Lot = View["lots"][number];
type DraftItem = { item: string; unit: string; left: number; source: "manual" | "photo" | "photo_edited" | "voice" };

const lc = (s: string) => s.toLowerCase();
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const listText = (items: { left: number; item: string }[]) => {
  const parts = items.filter((i) => i.left > 0).map((i) => `${i.left} ${lc(i.item)}`);
  return parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
};

function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

export function RescueScreen() {
  const view = useData<View | null>("rescues/active", 2500).data;
  if (view === undefined) return <p className="py-16 text-center text-muted" aria-busy="true">Loading…</p>;
  if (!view || !view.rescue.open) return <StartRescue last={view} />;
  return <LiveRescue view={view} />;
}

// ---- no rescue running ---------------------------------------------------------
function StartRescue({ last }: { last: View | null }) {
  const events = useData<EventRow[]>("events").data;
  const [error, setError] = useState<string | null>(null);
  const today = new Date().toLocaleDateString("en-CA");
  const upcoming = (events ?? []).filter((e) => e.date >= today).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 10);
  return (
    <div className="flex flex-col gap-4">
      {last ? <Summary view={last} /> : null}
      {events === undefined ? <div className="h-20 animate-pulse rounded-[12px] bg-card/60" /> : !events.length ? (
        <EmptyState sentence="Add your first event." action={<Link href="/events/new" className="inline-flex h-11 items-center gap-2 rounded-[8px] bg-ink px-4 font-semibold text-white"><Plus size={18} /> Add event</Link>} />
      ) : (
        <section className="flex flex-col gap-2" aria-label="Start a rescue">
          <h2 className="font-display text-xl font-semibold">{last ? "Start another rescue" : "Pick today's event to start"}</h2>
          {upcoming.length ? upcoming.map((e) => (
            <Card key={e._id} className="flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">{e.name}</p>
                <p className="truncate text-sm text-muted">{e.venue}</p>
              </div>
              <span className="shrink-0 text-sm text-muted">{niceDate(e.date)}</span>
              <Button variant="secondary" onClick={async () => { setError(null); try { await send("POST", "rescues", { eventId: e._id }); } catch (err) { setError(errorText(err)); } }}>Start</Button>
            </Card>
          )) : <p className="text-muted">No events today or later. <Link href="/events/new" className="font-semibold text-accent">Add one</Link>.</p>}
          <ErrorLine text={error} />
        </section>
      )}
    </div>
  );
}

// ---- rescue running ------------------------------------------------------------
function LiveRescue({ view }: { view: View }) {
  const [sheet, setSheet] = useState(false);
  const [draft, setDraft] = useState<DraftItem[] | null>(null);
  // An alert error must outlive the confirm card, which closes once the amounts are saved.
  const [notice, setNotice] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-3">
      <CountdownBar view={view} onOpen={() => setSheet(true)} />
      <Thread view={view} />
      {view.journeyStep === "photo" && !draft ? <PhotoStep view={view} onDraft={setDraft} /> : null}
      {view.journeyStep === "photo" && draft ? <ConfirmCard view={view} draft={draft} setDraft={setDraft} onAlertError={setNotice} /> : null}
      {view.journeyStep === "match" ? <MatchRetry view={view} notice={notice} /> : null}
      {view.journeyStep === "outreach" || view.journeyStep === "done" ? view.lots.map((l) => <LotCard key={l.id} lot={l} sample={view.rescue.sample} />) : null}
      <Composer view={view} onDraft={setDraft} drafting={Boolean(draft)} />
      <Sheet open={sheet} onClose={() => setSheet(false)} title="Status"><StatusBody view={view} /></Sheet>
    </div>
  );
}

function stateLine(view: View) {
  const open = view.lots.filter((l) => l.status !== "delivered" && l.status !== "unclaimed");
  if (view.journeyStep === "photo") return "Count what's left";
  if (view.journeyStep === "match") return "Ready to call nonprofits";
  if (!open.length) return "All lots settled";
  const l = open[0];
  return `${l.portions} ${lc(l.item)} · ${l.label.replace(/^.*said yes\. /, "").toLowerCase()}`;
}

function CountdownBar({ view, onOpen }: { view: View; onOpen: () => void }) {
  const now = useNow();
  const left = Math.max(0, view.rescue.deadline - now);
  const total = Math.max(60_000, view.rescue.deadline - view.rescue.createdAt);
  const mm = Math.floor(left / 60_000), ss = Math.floor((left % 60_000) / 1000);
  const urgent = left < 10 * 60_000;
  const frac = Math.min(1, left / total);
  const R = 18, C = 2 * Math.PI * R;
  return (
    <button type="button" onClick={onOpen} aria-label="Open status"
      className="sticky top-14 z-20 flex w-full items-center gap-3 rounded-[12px] bg-card p-3 text-left">
      <svg width="44" height="44" viewBox="0 0 44 44" aria-hidden className="shrink-0 -rotate-90">
        <circle cx="22" cy="22" r={R} fill="none" stroke="var(--color-accent-soft)" strokeWidth="5" />
        <circle cx="22" cy="22" r={R} fill="none" stroke={urgent ? "var(--color-urgent)" : "var(--color-accent)"} strokeWidth="5" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - frac)} />
      </svg>
      <div className="min-w-0 flex-1">
        <p className={`font-display text-xl font-semibold tabular-nums ${urgent ? "text-[#b03c0e]" : ""}`}>{String(mm).padStart(2, "0")}:{String(ss).padStart(2, "0")}</p>
        <p className="truncate text-sm text-muted">{stateLine(view)}</p>
      </div>
      {view.rescue.sample ? <span className="shrink-0 rounded-full bg-accent-soft px-2.5 py-1 text-xs font-semibold">Sample data</span> : null}
      <ChevronUp size={20} className="shrink-0 text-muted" />
    </button>
  );
}

function Thread({ view }: { view: View }) {
  const count = view.feed.length;
  const first = useRef(true);
  // New activity: follow it to the bottom of the page (where the live cards and composer are),
  // unless the organiser has scrolled up to read something.
  useEffect(() => {
    const nearBottom = window.innerHeight + window.scrollY >= document.body.scrollHeight - 400;
    if (first.current || nearBottom) window.scrollTo({ top: document.body.scrollHeight, behavior: first.current ? "auto" : "smooth" });
    first.current = false;
  }, [count]);
  return (
    <ol className="flex flex-col gap-2" aria-label="Rescue thread" aria-live="polite">
      {view.feed.map((f) => f.kind === "you" ? (
        <li key={f.id} className="ml-10 self-end rounded-[12px] bg-ink px-3.5 py-2.5 text-white">{f.text}</li>
      ) : (
        <li key={f.id} className="mr-6 flex items-start gap-2">
          <span aria-hidden className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-ink text-[11px] font-semibold text-white">HQ</span>
          <p className={`rounded-[12px] px-3.5 py-2.5 ${f.kind === "error" ? "bg-urgent-soft text-[#9a2f08]" : "bg-card"}`}>{f.text}</p>
        </li>
      ))}
    </ol>
  );
}

// ---- step: what's left ---------------------------------------------------------
function PhotoStep({ view, onDraft }: { view: View; onDraft: (d: DraftItem[]) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const onFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true); setError(null);
    try {
      const form = new FormData();
      for (const f of [...files].slice(0, 4)) form.append("photo", await shrinkPhoto(f), "photo.jpg");
      form.append("ordered", JSON.stringify(view.event.items));
      const r = await send<{ items: { item: string; count: number; unit: string }[]; unreadable: boolean }>("POST", "ai/estimate", form);
      if (r.unreadable || !r.items.length) setError("Couldn't read that photo. Try again or count by hand.");
      else onDraft(r.items.map((i) => ({ item: cap(i.item), unit: i.unit, left: i.count, source: "photo" as const })));
    } catch (e) { setError(errorText(e, "Couldn't read that photo. Try again or count by hand.")); }
    setBusy(false);
    if (camera.current) camera.current.value = "";
    if (gallery.current) gallery.current.value = "";
  };
  const byHand = () => onDraft(view.event.items.length ? view.event.items.map((i) => ({ item: i.item, unit: "portions", left: 0, source: "manual" as const })) : [{ item: "", unit: "portions", left: 0, source: "manual" }]);
  return (
    <Card className="flex flex-col gap-3">
      <p className="font-semibold">What&apos;s left from {view.event.name}?</p>
      <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => onFiles(e.target.files)} />
      <input ref={gallery} type="file" accept="image/*" multiple className="hidden" onChange={(e) => onFiles(e.target.files)} />
      <Button size="lg" full icon={busy ? <Loader2 size={20} className="animate-spin" /> : <Camera size={20} />} disabled={busy} onClick={() => camera.current?.click()}>
        {busy ? "Looking at your photo…" : "Take a photo of what's left"}
      </Button>
      <div className="flex flex-wrap gap-x-4">
        <Button variant="ghost" icon={<Images size={18} />} disabled={busy} onClick={() => gallery.current?.click()}>Choose from gallery</Button>
        <Button variant="ghost" disabled={busy} onClick={byHand}>Count by hand</Button>
      </div>
      <p className="text-sm text-muted">Or tap the mic and say it, like “100 tacos and 6 sandwiches”.</p>
      <ErrorLine text={error} />
    </Card>
  );
}

function ConfirmCard({ view, draft, setDraft, onAlertError }: { view: View; draft: DraftItem[]; setDraft: (d: DraftItem[] | null) => void; onAlertError: (m: string | null) => void }) {
  const [editing, setEditing] = useState(draft.some((d) => d.source === "manual"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const items = draft.filter((d) => d.item.trim());
  const sentence = listText(items);
  const edit = (i: number, patch: Partial<DraftItem>) => setDraft(draft.map((d, j) => j === i ? { ...d, ...patch, source: d.source === "photo" ? "photo_edited" : d.source } : d));
  const go = async () => {
    setBusy(true); setError(null);
    try {
      await send("POST", "rescues/report", { rescueId: view.rescue._id, items: items.map(({ item, unit, left, source }) => ({ item, unit, left, source })) });
      setDraft(null);
      onAlertError(null);
      if (items.some((i) => i.left > 0)) await send("POST", "rescues/alert", { rescueId: view.rescue._id }).catch((e) => onAlertError(errorText(e)));
    } catch (e) { setError(errorText(e)); }
    setBusy(false);
  };
  return (
    <Card className="flex flex-col gap-4">
      <p className="font-display text-xl font-semibold">{sentence ? `About ${sentence}.` : "Nothing left over."}</p>
      {editing ? (
        <div className="flex flex-col gap-3">
          {draft.map((d, i) => (
            <div key={i} className="flex flex-col gap-2 rounded-[8px] bg-field p-3">
              <div className="flex items-center gap-2">
                <TextInput aria-label="Food name" value={d.item} onChange={(e) => edit(i, { item: e.target.value })} placeholder="Tacos" className="bg-white" />
                <button type="button" aria-label={`Remove ${d.item || "item"}`} onClick={() => setDraft(draft.filter((_, j) => j !== i))} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white"><Trash2 size={18} /></button>
              </div>
              <Stepper label={`${d.item || "item"} left`} value={d.left} onChange={(n) => edit(i, { left: n })} step={d.left >= 50 ? 10 : 1} />
            </div>
          ))}
          <Button variant="ghost" icon={<Plus size={18} />} className="self-start" onClick={() => setDraft([...draft, { item: "", unit: "portions", left: 0, source: "manual" }])}>Add food</Button>
        </div>
      ) : null}
      {!view.anyPlacePhone ? <p className="rounded-[8px] bg-urgent-soft p-3 text-sm text-[#9a2f08]">No nonprofit has a phone yet. <Link href="/nonprofits" className="font-semibold underline-offset-2">Add a phone</Link></p> : null}
      <ErrorLine text={error} />
      <Button size="lg" full disabled={busy || !items.length || (!view.anyPlacePhone && items.some((i) => i.left > 0))} onClick={go}>
        {busy ? "Alerting…" : items.some((i) => i.left > 0) ? "Yes, alert nonprofits" : "Confirm nothing is left"}
      </Button>
      <div className="flex gap-2">
        {!editing ? <Button variant="secondary" onClick={() => setEditing(true)}>Fix</Button> : null}
        <Button variant="ghost" onClick={() => setDraft(null)}>Start over</Button>
      </div>
    </Card>
  );
}

// Report confirmed but nobody could be called yet (no nonprofit had a phone).
function MatchRetry({ view, notice }: { view: View; notice: string | null }) {
  const [error, setError] = useState<string | null>(notice);
  useEffect(() => setError(notice), [notice]);
  return (
    <Card className="flex flex-col gap-3">
      <p className="font-semibold">Ready to call nonprofits about {listText(view.lots.map((l) => ({ left: l.portions, item: l.item })))}.</p>
      {!view.anyPlacePhone ? <p className="text-sm text-[#9a2f08]">No nonprofit has a phone yet. <Link href="/nonprofits" className="font-semibold">Add a phone</Link></p> : null}
      <ErrorLine text={error} />
      <Button size="lg" full disabled={!view.anyPlacePhone} onClick={async () => { setError(null); try { await send("POST", "rescues/alert", { rescueId: view.rescue._id }); } catch (e) { setError(errorText(e)); } }}>Alert nonprofits</Button>
    </Card>
  );
}

// ---- outreach ------------------------------------------------------------------
const placeTone = (s: Lot["places"][number]["status"]) =>
  s === "accepted" ? ["done", "Said yes"] as const : s === "calling" ? ["progress", "Calling"] as const : s === "declined" ? ["idle", "Said no"] as const
    : s === "taken" ? ["idle", "Someone else said yes first"] as const : s === "skipped" ? ["urgent", "No phone, skipped"] as const
      : s === "unclaimed" ? ["urgent", "No answer"] as const : ["idle", "Not called yet"] as const;
const stepTone = (s: Lot["steps"][number]["state"]) => s === "done" ? "done" : s === "active" ? "progress" : s === "failed" || s === "waiting" ? "urgent" : "idle";

function LotCard({ lot, sample }: { lot: Lot; sample: boolean }) {
  const now = useNow();
  const [error, setError] = useState<string | null>(null);
  const mins = lot.placeDeadline ? Math.max(0, Math.ceil((lot.placeDeadline - now) / 60_000)) : null;
  const sim = async (offerId: string, action: "accept" | "decline" | "delivered") => {
    setError(null);
    try { await send("POST", "rescues/demo/simulate", { offerId, action }); } catch (e) { setError(errorText(e)); }
  };
  const calling = lot.places.filter((p) => p.status === "calling");
  return (
    <Card className="flex flex-col gap-3" as="section">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-display text-lg font-semibold">{lot.portions} {lc(lot.item)}</h2>
        {lot.status === "calling_places" && mins !== null ? <span className="text-sm text-muted">{mins} min to answer</span> : null}
      </div>
      <StatusDot tone={lot.status === "delivered" ? "done" : lot.status === "unclaimed" ? "urgent" : "progress"} text={lot.label} />
      {lot.status === "calling_places" ? <p className="text-sm text-muted">{(() => { const n = lot.places.filter((p) => p.phoneSet).length; return `Calling ${n} ${n === 1 ? "nonprofit" : "nonprofits"}. First yes gets it.`; })()}</p> : null}
      <ul className="flex flex-col gap-2" aria-label="Nonprofits">
        {lot.places.map((p) => { const [tone, text] = placeTone(p.status); return (
          <li key={p.offerId} className="flex items-center justify-between gap-3">
            <span className="min-w-0 truncate">{p.name}</span>
            <StatusDot tone={tone} text={text} />
          </li>
        ); })}
      </ul>
      {lot.status !== "calling_places" && lot.status !== "proposed" && lot.status !== "unclaimed" ? (
        <ol className="flex flex-col gap-1.5" aria-label="Progress">
          {lot.steps.slice(1).map((s) => <li key={s.key}><StatusDot tone={stepTone(s.state)} text={s.label} /></li>)}
        </ol>
      ) : null}
      {sample ? (
        <div className="flex flex-wrap gap-2 rounded-[8px] bg-field p-3">
          <span className="w-full text-xs font-semibold uppercase tracking-wide text-muted">Demo</span>
          {calling[0] ? <><Button variant="secondary" onClick={() => sim(calling[0].offerId, "accept")}>{calling[0].name} says yes</Button>
            <Button variant="secondary" onClick={() => sim(calling[0].offerId, "decline")}>{calling[0].name} says no</Button></> : null}
          {lot.status === "calling_volunteer" && lot.offerId ? <><Button variant="secondary" onClick={() => sim(lot.offerId!, "accept")}>{lot.volunteerName} accepts</Button>
            <Button variant="secondary" onClick={() => sim(lot.offerId!, "decline")}>{lot.volunteerName} declines</Button></> : null}
          {lot.status === "on_the_way" && lot.offerId ? <Button variant="secondary" onClick={() => sim(lot.offerId!, "delivered")}>{lot.volunteerName} delivered it</Button> : null}
          <ErrorLine text={error} />
        </div>
      ) : null}
    </Card>
  );
}

function Summary({ view }: { view: View }) {
  const s = view.summary;
  return (
    <Card className="flex flex-col gap-3" as="section">
      <h2 className="font-display text-xl font-semibold">{view.event.name}: {view.rescue.status === "resolved" ? "all rescued" : "rescue finished"}</h2>
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-[8px] bg-done-soft p-3"><p className="font-display text-2xl font-semibold text-done">{s.rescued}</p><p className="text-sm">rescued</p></div>
        <div className="rounded-[8px] bg-field p-3"><p className="font-display text-2xl font-semibold">{s.notRescued}</p><p className="text-sm">not rescued</p></div>
      </div>
      {s.byPlace.length ? (
        <ul className="flex flex-col gap-1.5" aria-label="By nonprofit">
          {s.byPlace.map((p) => <li key={p.name} className="flex justify-between gap-3"><span className="truncate">{p.name}</span><span className="shrink-0 text-muted">{p.rescued} of {p.portions}</span></li>)}
        </ul>
      ) : null}
    </Card>
  );
}

function StatusBody({ view }: { view: View }) {
  const s = view.summary;
  const total = Math.max(1, view.rescue.total);
  const unclaimed = view.lots.filter((l) => l.status === "unclaimed").reduce((n, l) => n + l.portions, 0);
  const seg = (n: number) => `${(n / total) * 100}%`;
  return (
    <div className="flex flex-col gap-5 pb-2">
      <p>{view.journeyStep === "photo" ? "Waiting for what's left." : `${s.rescued} of ${view.rescue.total} portions delivered, ${s.onTheWay} on the way.`}</p>
      <div className="flex h-3 w-full overflow-hidden rounded-full bg-field" aria-hidden>
        <span className="bg-done" style={{ width: seg(s.rescued) }} />
        <span className="bg-accent" style={{ width: seg(s.onTheWay) }} />
        <span className="bg-urgent" style={{ width: seg(unclaimed) }} />
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <StatusDot tone="done" text={`${s.rescued} rescued`} /><StatusDot tone="progress" text={`${s.onTheWay} on the way`} /><StatusDot tone="urgent" text={`${unclaimed} unclaimed`} />
      </div>
      <section className="flex flex-col gap-2" aria-label="Nonprofits">
        <h3 className="font-semibold">Nonprofits</h3>
        {view.nonprofits.map((p) => <div key={p.id} className="flex justify-between gap-3"><span className="truncate">{p.name}</span><StatusDot tone={p.calling ? "progress" : p.phoneSet ? "idle" : "urgent"} text={p.calling ? "Calling" : p.phoneSet ? "Ready" : "No phone"} /></div>)}
        {!view.nonprofits.length ? <Link href="/nonprofits/new" className="font-semibold text-accent">Add a nonprofit</Link> : null}
      </section>
      <section className="flex flex-col gap-2" aria-label="Volunteers">
        <h3 className="font-semibold">Volunteers</h3>
        {view.volunteers.map((v) => (
          <div key={v.id} className="flex items-center gap-3"><Avatar name={v.name} /><span className="min-w-0 flex-1 truncate">{v.name}</span>
            <StatusDot tone={v.status === "dropped_off" ? "done" : ["asked", "accepted", "on_the_way"].includes(v.status) ? "progress" : !v.phoneSet || !v.optedIn ? "urgent" : "idle"}
              text={{ ready: v.phoneSet ? (v.optedIn ? "Free" : "Paused") : "No phone", asked: "Being called", accepted: "On the way", on_the_way: "On the way", dropped_off: "Delivered", declined: "Said no" }[v.status]} />
          </div>
        ))}
        {!view.volunteers.length ? <Link href="/volunteers/new" className="font-semibold text-accent">Add a volunteer</Link> : null}
      </section>
    </div>
  );
}

// ---- composer: mic first, text as fallback ----------------------------------------
function Composer({ view, onDraft, drafting }: { view: View; onDraft: (d: DraftItem[]) => void; drafting: boolean }) {
  const post = (args: { rescueId: string; text: string }) => send("POST", "rescues/update", args);
  const parse = (args: { text: string }) => send<{ items: { item: string; left: number; unit: string }[] }>("POST", "ai/parse", args);
  const [text, setText] = useState("");
  const [state, setState] = useState<"idle" | "recording" | "working">("idle");
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<{ stop: () => Promise<Blob> } | null>(null);
  const [mic, setMic] = useState(false);
  useEffect(() => setMic(canRecord()), []);
  useEffect(() => {
    if (state !== "recording") return;
    const t0 = Date.now();
    const t = setInterval(() => { const s = Math.floor((Date.now() - t0) / 1000); setElapsed(s); if (s >= 60) void stop(); }, 250);
    return () => clearInterval(t);
  });
  const reporting = view.journeyStep === "photo" && !drafting;
  const handle = async (said: string) => {
    if (!said.trim()) return;
    if (reporting) {
      await post({ rescueId: view.rescue._id, text: said }); // show what was said or typed as a You bubble
      const r = await parse({ text: said });
      if (!r.items.length) return setError("I didn't catch any amounts. Try “100 tacos and 6 sandwiches”.");
      onDraft(r.items.map((i) => ({ ...i, item: cap(i.item), source: "voice" as const })));
    } else await post({ rescueId: view.rescue._id, text: said });
  };
  const submit = async () => {
    setError(null); setState("working");
    try { await handle(text); setText(""); } catch (e) { setError(errorText(e)); }
    setState("idle");
  };
  const start = async () => {
    setError(null);
    try { rec.current = await startRecording(); setElapsed(0); setState("recording"); }
    catch { setError("Allow the microphone to talk instead of typing."); }
  };
  const stop = async () => {
    if (!rec.current) return;
    setState("working");
    try {
      const blob = await rec.current.stop();
      rec.current = null;
      const form = new FormData();
      form.append("audio", blob, `voice.${blob.type.includes("mp4") ? "m4a" : "webm"}`);
      const { text: heard } = await send<{ text: string }>("POST", "ai/transcribe", form);
      if (!heard) setError("I didn't hear anything. Try again.");
      else await handle(heard);
    } catch (e) { setError(errorText(e, "Voice didn't work. Type instead.")); }
    setState("idle");
  };
  return (
    <div className="sticky bottom-20 z-20 flex flex-col gap-1.5 lg:bottom-4">
      <ErrorLine text={error} />
      <div className="flex items-center gap-2 rounded-[14px] bg-card p-2">
        <label className="flex-1">
          <span className="sr-only">{reporting ? "Say or type what's left" : "Post an update"}</span>
          <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && text.trim() && void submit()}
            placeholder={state === "recording" ? `Listening… ${elapsed}s` : reporting ? "Say or type what's left" : "Post an update to the team"}
            disabled={state !== "idle"} maxLength={280} className="h-12 w-full bg-transparent px-2 text-base outline-none placeholder:text-muted" />
        </label>
        {text.trim() ? (
          <button type="button" aria-label="Send" onClick={submit} disabled={state !== "idle"} className="flex h-12 w-12 items-center justify-center rounded-full bg-ink text-white"><Send size={20} /></button>
        ) : mic ? (
          <button type="button" aria-label={state === "recording" ? "Stop and send" : "Talk"} onClick={state === "recording" ? stop : start} disabled={state === "working"}
            className={`flex h-14 w-14 items-center justify-center rounded-full text-white ${state === "recording" ? "bg-urgent" : "bg-accent"}`}>
            {state === "working" ? <Loader2 size={22} className="animate-spin" /> : state === "recording" ? <Square size={20} /> : <Mic size={24} />}
          </button>
        ) : null}
      </div>
    </div>
  );
}
