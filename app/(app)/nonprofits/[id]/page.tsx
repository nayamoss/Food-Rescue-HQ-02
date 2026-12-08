"use client";
import { useMutation, useQuery } from "convex/react";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { Button, Card, ErrorLine, Field, InlineConfirm, Segmented, Stepper, TextInput } from "@/components/ui";
import { errorText } from "@/lib/errors";

type Kind = "prepared" | "packaged" | "drinks";
type PType = "shelter" | "kitchen" | "food bank";

export default function NonprofitDetail() {
  const { id } = useParams<{ id: string }>();
  const isNew = id === "new";
  const router = useRouter();
  const place = useQuery(api.places.get, isNew ? "skip" : { id: id as Id<"places"> });
  const create = useMutation(api.places.create);
  const update = useMutation(api.places.update);
  const remove = useMutation(api.places.remove);
  const [name, setName] = useState("");
  const [type, setType] = useState<PType>("shelter");
  const [distance, setDistance] = useState("1");
  const [capacity, setCapacity] = useState(100);
  const [accepts, setAccepts] = useState<Kind[]>(["prepared", "packaged", "drinks"]);
  const [address, setAddress] = useState("");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (place && !loaded) { setName(place.name); setType(place.type); setDistance(String(place.distanceMiles)); setCapacity(place.capacity); setAccepts(place.accepts); setAddress(place.address ?? ""); setLoaded(true); }
  }, [place, loaded]);
  const values = { name, type, distanceMiles: Number(distance), capacity, accepts, address: address || undefined };
  const save = async () => {
    setError(null);
    try {
      if (isNew) { await create({ ...values, phone: phone || undefined }); router.replace("/nonprofits"); }
      else { await update({ id: id as Id<"places">, ...values, ...(phone ? { phone } : {}) }); setPhone(""); router.replace("/nonprofits"); }
    } catch (e) { setError(errorText(e)); }
  };
  if (!isNew && place === undefined) return <p className="py-10 text-center text-muted">Loading…</p>;
  return (
    <Card className="flex flex-col gap-5">
      <Field label="Name">{(fid) => <TextInput id={fid} value={name} onChange={(e) => setName(e.target.value)} placeholder="Eastside Food Bank" maxLength={80} />}</Field>
      <div className="flex flex-col gap-1.5"><span className="text-sm font-semibold">Type</span>
        <Segmented label="Type" value={type} onChange={(v) => setType(v as PType)} options={[["shelter", "Shelter"], ["kitchen", "Kitchen"], ["food bank", "Food bank"]]} /></div>
      <div className="flex flex-col gap-1.5"><span className="text-sm font-semibold">Takes</span>
        <Segmented multi label="Takes" value={accepts} onChange={(v) => setAccepts(v as Kind[])} options={[["prepared", "Prepared food"], ["packaged", "Packaged food"], ["drinks", "Drinks"]]} /></div>
      <div className="flex flex-col gap-1.5"><span className="text-sm font-semibold">How many portions they can take</span>
        <Stepper label="portions" value={capacity} onChange={setCapacity} min={1} step={10} /></div>
      <Field label="Miles away">{(fid) => <TextInput id={fid} inputMode="decimal" value={distance} onChange={(e) => setDistance(e.target.value.replace(/[^\d.]/g, ""))} className="max-w-32" />}</Field>
      <Field label="Address (read to the volunteer)">{(fid) => <TextInput id={fid} value={address} onChange={(e) => setAddress(e.target.value)} placeholder="12 Main St" autoComplete="street-address" maxLength={200} />}</Field>
      <Field label="Phone" hint={place?.phoneSet ? `Saved: ending in ${place.phoneLast4}. Type a new one to replace it.` : "We call this number when there is food. 10-digit US number."}>
        {(fid) => <TextInput id={fid} type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder={place?.phoneSet ? `••• ••• ${place.phoneLast4}` : "762 235 7374"} />}
      </Field>
      <ErrorLine text={error} />
      <div className="flex flex-wrap gap-2">
        <Button onClick={save} disabled={!name.trim() || !accepts.length}>{isNew ? "Add nonprofit" : "Save"}</Button>
        {!isNew && place?.phoneSet ? <Button variant="ghost" onClick={async () => { try { await update({ id: id as Id<"places">, ...values, phone: null }); } catch (e) { setError(errorText(e)); } }}>Remove phone</Button> : null}
        {!isNew && !confirming ? <Button variant="ghost" onClick={() => setConfirming(true)}>Remove</Button> : null}
      </div>
      {confirming ? <InlineConfirm question={`Remove ${place?.name}?`} confirmLabel="Yes, remove" onCancel={() => setConfirming(false)}
        onConfirm={async () => { try { await remove({ id: id as Id<"places"> }); router.replace("/nonprofits"); } catch (e) { setError(errorText(e)); setConfirming(false); } }} /> : null}
    </Card>
  );
}
