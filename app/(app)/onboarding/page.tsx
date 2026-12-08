"use client";
import { useMutation } from "convex/react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import { Button, Field, TextInput } from "@/components/ui";
import { errorText } from "@/lib/errors";

export default function Onboarding() {
  const create = useMutation(api.orgs.create);
  const router = useRouter();
  const [name, setName] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setError("Name is required.");
    setBusy(true);
    try { await create({ name }); router.replace("/rescue"); } catch (err) { setError(errorText(err)); setBusy(false); }
  };
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[var(--container-app)] flex-col gap-6 px-4 pt-[max(3rem,env(safe-area-inset-top))]">
      <h1 className="font-display text-3xl font-semibold">Name your organisation</h1>
      <p className="text-muted">This is who nonprofits and volunteers hear from. You can change it later in Settings.</p>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label="Organisation name" error={error}>{(id) => <TextInput id={id} value={name} onChange={(e) => { setName(e.target.value); setError(undefined); }} placeholder="Riverside Events" autoFocus maxLength={80} />}</Field>
        <Button type="submit" size="lg" full disabled={busy}>{busy ? "Creating…" : "Create organisation"}</Button>
      </form>
    </main>
  );
}
