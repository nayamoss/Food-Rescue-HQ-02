"use client";
import { useAction, useMutation, useQuery } from "convex/react";
import { useParams, useRouter } from "next/navigation";
import { Phone } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { Button, Card, ErrorLine, Field, InlineConfirm, Segmented, TextInput } from "@/components/ui";
import { errorText } from "@/lib/errors";

export default function VolunteerDetail() {
  const { id } = useParams<{ id: string }>();
  const isNew = id === "new";
  const router = useRouter();
  const vol = useQuery(api.volunteers.get, isNew ? "skip" : { id: id as Id<"volunteers"> });
  const mine = useQuery(api.orgs.mine);
  const create = useMutation(api.volunteers.create);
  const update = useMutation(api.volunteers.update);
  const remove = useMutation(api.volunteers.remove);
  const connect = useAction(api.calls.connectVolunteer);
  const [name, setName] = useState("");
  const [optedIn, setOptedIn] = useState(true);
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [callError, setCallError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => { if (vol && !loaded) { setName(vol.name); setOptedIn(vol.optedIn); setLoaded(true); } }, [vol, loaded]);
  const save = async () => {
    setError(null);
    try {
      if (isNew) await create({ name, optedIn, phone: phone || undefined });
      else await update({ id: id as Id<"volunteers">, name, optedIn, ...(phone ? { phone } : {}) });
      router.replace("/volunteers");
    } catch (e) { setError(errorText(e)); }
  };
  const call = async () => {
    setCallError(null); setNote(null);
    try { setNote((await connect({ volunteerId: id as Id<"volunteers"> })).message); } catch (e) { setCallError(errorText(e)); }
  };
  if (!isNew && vol === undefined) return <p className="py-10 text-center text-muted">Loading…</p>;
  const canCall = !isNew && vol?.phoneSet && mine?.org?.phoneSet;
  return (
    <div className="flex flex-col gap-4">
      {!isNew ? (
        <Card className="flex flex-col gap-2">
          <Button variant="secondary" icon={<Phone size={18} />} onClick={call} disabled={!canCall}>Call {vol?.name.split(" ")[0]}</Button>
          {!canCall ? <p className="text-sm text-muted">{!vol?.phoneSet ? "Add their phone to call them." : "Add your own phone in Settings to call from here."}</p> : null}
          {note ? <p className="text-sm text-done">{note}</p> : null}
          <ErrorLine text={callError} />
        </Card>
      ) : null}
      <Card className="flex flex-col gap-5">
        <Field label="Name">{(fid) => <TextInput id={fid} value={name} onChange={(e) => setName(e.target.value)} placeholder="Jordan Lee" maxLength={80} autoComplete="name" />}</Field>
        <Field label="Phone" hint={vol?.phoneSet ? `Saved: ending in ${vol.phoneLast4}. Type a new one to replace it.` : "We call this number to ask them to carry food. 10-digit US number."}>
          {(fid) => <TextInput id={fid} type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder={vol?.phoneSet ? `••• ••• ${vol.phoneLast4}` : "762 235 7374"} />}
        </Field>
        <div className="flex flex-col gap-1.5"><span className="text-sm font-semibold">Can we ask them?</span>
          <Segmented label="Can we ask them" value={optedIn ? "yes" : "no"} onChange={(v) => setOptedIn(v === "yes")} options={[["yes", "Yes"], ["no", "Not now"]]} /></div>
        <ErrorLine text={error} />
        <div className="flex flex-wrap gap-2">
          <Button onClick={save} disabled={!name.trim()}>{isNew ? "Add volunteer" : "Save"}</Button>
          {!isNew && vol?.phoneSet ? <Button variant="ghost" onClick={async () => { try { await update({ id: id as Id<"volunteers">, name, optedIn, phone: null }); } catch (e) { setError(errorText(e)); } }}>Remove phone</Button> : null}
          {!isNew && !confirming ? <Button variant="ghost" onClick={() => setConfirming(true)}>Remove</Button> : null}
        </div>
        {confirming ? <InlineConfirm question={`Remove ${vol?.name}?`} confirmLabel="Yes, remove" onCancel={() => setConfirming(false)}
          onConfirm={async () => { try { await remove({ id: id as Id<"volunteers"> }); router.replace("/volunteers"); } catch (e) { setError(errorText(e)); setConfirming(false); } }} /> : null}
      </Card>
    </div>
  );
}
