"use client";
// Volunteer job page. No sign-in: the token in the link is the only credential and shows only this job.
import { useParams } from "next/navigation";
import { useState } from "react";
import { Zap } from "lucide-react";
import { send, useData } from "@/lib/api";
import { Button, Card, ErrorLine } from "@/components/ui";
import { errorText } from "@/lib/errors";

export default function VolunteerPage() {
  const { token } = useParams<{ token: string }>();
  type Job = { expired: true; message: string } | { expired: false; firstName: string; item: string; portions: number; pickup: string; dropoff: { name: string; address: string }; deadline: number | null; status: "asked" | "carrying" | "delivered" | "closed" };
  const job = useData<Job>(`link/${encodeURIComponent(token)}`, 5000).data;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const act = async (action: "accept" | "decline" | "delivered") => {
    setBusy(true); setError(null);
    try { await send("POST", `link/${encodeURIComponent(token)}`, { action }); } catch (e) { setError(errorText(e)); }
    setBusy(false);
  };
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[var(--container-app)] flex-col gap-4 px-4 pb-10 pt-[max(1.5rem,env(safe-area-inset-top))]">
      <span aria-hidden className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-ink text-white"><Zap size={20} /></span>
      {job === undefined ? <p className="text-muted">Loading…</p> : job.expired ? (
        <p className="text-lg">{job.message}</p>
      ) : (
        <>
          <h1 className="font-display text-3xl font-semibold">Hi {job.firstName}</h1>
          <Card className="flex flex-col gap-3">
            <p className="font-display text-xl font-semibold">{job.portions} {job.item.toLowerCase()}</p>
            <div className="flex justify-between gap-4"><span className="text-muted">Pick up</span><span className="text-right font-semibold">{job.pickup}</span></div>
            <div className="flex justify-between gap-4"><span className="text-muted">Drop off</span><span className="text-right font-semibold">{job.dropoff.name}{job.dropoff.address ? `, ${job.dropoff.address}` : ""}</span></div>
            {job.deadline ? <div className="flex justify-between gap-4"><span className="text-muted">Get it there by</span><span className="font-semibold">{new Date(job.deadline).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span></div> : null}
          </Card>
          <ErrorLine text={error} />
          {job.status === "asked" ? (
            <div className="flex flex-col gap-2">
              <Button size="lg" full disabled={busy} onClick={() => act("accept")}>Accept</Button>
              <Button variant="secondary" full disabled={busy} onClick={() => act("decline")}>Decline</Button>
            </div>
          ) : job.status === "carrying" ? (
            <Button size="lg" full disabled={busy} onClick={() => act("delivered")}>Delivered</Button>
          ) : job.status === "delivered" ? (
            <p className="text-lg text-done">Thank you. It&apos;s recorded.</p>
          ) : <p className="text-lg">This job is closed. Thank you.</p>}
        </>
      )}
    </main>
  );
}
