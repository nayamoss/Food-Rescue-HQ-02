"use client";
import { useMutation, useQuery } from "convex/react";
import { useEffect, useState } from "react";
import { api } from "@/convex/_generated/api";
import { Button, Card, ErrorLine, Field, Stepper, TextInput } from "@/components/ui";
import { errorText } from "@/lib/errors";

export default function SettingsPage() {
  const mine = useQuery(api.orgs.mine);
  const update = useMutation(api.orgs.update);
  const org = mine?.org;
  const [name, setName] = useState("");
  const [minutes, setMinutes] = useState(45);
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => { if (org) { setName(org.name); setMinutes(org.defaultGoodForMinutes); } }, [org]);
  if (!org) return null;
  const owner = mine?.role === "owner";
  const dirty = name !== org.name || minutes !== org.defaultGoodForMinutes || phone.trim() !== "";
  const save = async (patch: Parameters<typeof update>[0]) => {
    setError(null); setSaved(false);
    try { await update(patch); setPhone(""); setSaved(true); } catch (e) { setError(errorText(e)); }
  };
  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-5">
        <Field label="Organisation name">{(id) => <TextInput id={id} value={name} onChange={(e) => setName(e.target.value)} disabled={!owner} maxLength={80} />}</Field>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold">How long food stays safe, by default (minutes)</span>
          <Stepper label="minutes" value={minutes} onChange={setMinutes} min={15} max={480} step={15} />
        </div>
        <Field label="Your phone" hint={org.phoneSet ? `Saved: ending in ${org.phoneLast4}. Used to connect you to volunteers.` : "Used to connect you to volunteers. 10-digit US number."}>
          {(id) => <TextInput id={id} type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder={org.phoneSet ? `••• ••• ${org.phoneLast4}` : "762 235 7374"} disabled={!owner} />}
        </Field>
        <ErrorLine text={error} />
        {saved && !dirty ? <p className="text-sm text-done">Saved.</p> : null}
        {owner ? (
          <div className="flex flex-wrap gap-2">
            <Button disabled={!dirty} onClick={() => save({ name, defaultGoodForMinutes: minutes, ...(phone.trim() ? { coordinatorPhone: phone } : {}) })}>Save</Button>
            {org.phoneSet ? <Button variant="ghost" onClick={() => save({ coordinatorPhone: null })}>Remove my phone</Button> : null}
          </div>
        ) : <p className="text-sm text-muted">Only the owner can change these.</p>}
      </Card>
    </div>
  );
}
