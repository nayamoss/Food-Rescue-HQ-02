"use client";
// Mobile first: top bar + bottom tabs on phones and tablets. From 1024px the same four tabs move to a
// left sidebar and the content stays one readable column. No laptop-only features.
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useClerk, useUser } from "@clerk/nextjs";
import { useMutation, useQuery } from "convex/react";
import { Building2, CalendarDays, ChevronLeft, Settings, UserRound, Users, Zap } from "lucide-react";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import { Button, ErrorLine, IconButton, Sheet } from "@/components/ui";
import { errorText } from "@/lib/errors";

const TABS = [
  { href: "/rescue", label: "Rescue", icon: Zap },
  { href: "/events", label: "Events", icon: CalendarDays },
  { href: "/nonprofits", label: "Nonprofits", icon: Building2 },
  { href: "/volunteers", label: "Volunteers", icon: Users },
] as const;

export function titleFor(path: string) {
  if (path.startsWith("/settings")) return "Settings";
  return TABS.find((t) => path.startsWith(t.href))?.label ?? "Food Rescue HQ";
}

export function AppShell({ children, live }: { children: React.ReactNode; live: boolean }) {
  const path = usePathname();
  const [account, setAccount] = useState(false);
  // Detail pages (/events/abc) get a back button to their list.
  const parent = /^\/(events|nonprofits|volunteers)\/[^/]+$/.test(path) ? path.replace(/\/[^/]+$/, "") : path === "/settings" ? "/rescue" : null;
  return (
    <div className="min-h-dvh lg:flex">
      <aside className="hidden lg:flex lg:w-56 lg:shrink-0 lg:flex-col lg:gap-1 lg:px-3 lg:py-4">
        <Logo />
        <nav aria-label="Main" className="mt-4 flex flex-col gap-1">
          {TABS.map((t) => (
            <Link key={t.href} href={t.href} aria-current={path.startsWith(t.href) ? "page" : undefined}
              className={`flex h-11 items-center gap-3 rounded-[var(--radius-control)] px-3 ${path.startsWith(t.href) ? "bg-card font-semibold" : "text-ink"}`}>
              <t.icon size={20} /> {t.label}
              {t.href === "/rescue" && live ? <span className="ml-auto h-2 w-2 rounded-full bg-urgent" aria-label="Rescue running" /> : null}
            </Link>
          ))}
        </nav>
      </aside>
      <div className="flex min-h-dvh flex-1 flex-col">
        <header className="sticky top-0 z-30 bg-page/95 backdrop-blur pt-[env(safe-area-inset-top)]">
          <div className="mx-auto flex h-14 w-full max-w-[var(--container-app)] items-center gap-3 px-4">
            {parent ? (
              <Link href={parent} aria-label="Back" className="-ml-2 flex h-11 w-11 items-center justify-center rounded-full text-ink active:bg-accent-soft"><ChevronLeft size={24} /></Link>
            ) : <span className="lg:hidden"><LogoMark /></span>}
            <h1 className="font-display text-xl font-semibold">{titleFor(path)}</h1>
            <IconButton label="Account" icon={<UserRound size={20} />} onClick={() => setAccount(true)} className="ml-auto" />
          </div>
        </header>
        <main className="mx-auto w-full max-w-[var(--container-app)] flex-1 px-4 pb-28 pt-2 lg:pb-10">{children}</main>
        <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 bg-card pb-[env(safe-area-inset-bottom)] lg:hidden">
          <div className="mx-auto grid h-16 max-w-[var(--container-app)] grid-cols-4">
            {TABS.map((t) => {
              const on = path.startsWith(t.href);
              return (
                <Link key={t.href} href={t.href} aria-current={on ? "page" : undefined} className={`relative flex flex-col items-center justify-center gap-0.5 text-xs ${on ? "font-semibold text-accent" : "text-muted"}`}>
                  <t.icon size={22} />
                  {t.label}
                  {t.href === "/rescue" && live ? <span className="absolute right-[calc(50%-18px)] top-2.5 h-2 w-2 rounded-full bg-urgent" aria-label="Rescue running" /> : null}
                </Link>
              );
            })}
          </div>
        </nav>
      </div>
      <AccountSheet open={account} onClose={() => setAccount(false)} />
    </div>
  );
}

function LogoMark() {
  return <span aria-hidden className="flex h-8 w-8 items-center justify-center rounded-[8px] bg-ink text-white"><Zap size={18} /></span>;
}
function Logo() {
  return <Link href="/rescue" className="flex items-center gap-2 px-2 font-display text-lg font-semibold"><LogoMark /> Food Rescue HQ</Link>;
}

function AccountSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user } = useUser();
  const { signOut } = useClerk();
  const router = useRouter();
  const view = useQuery(api.rescues.active);
  const events = useQuery(api.events.list);
  const start = useMutation(api.rescues.start);
  const createEvent = useMutation(api.events.create);
  const fastForward = useMutation(api.rescues.demoFastForward);
  const endRescue = useMutation(api.rescues.end);
  const [error, setError] = useState<string | null>(null);
  const live = view?.rescue.open ? view : null;
  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try { await fn(); onClose(); router.push("/rescue"); } catch (e) { setError(errorText(e)); }
  };
  const sampleRescue = () => run(async () => {
    const today = new Date().toLocaleDateString("en-CA");
    const existing = events?.find((e) => e.name === "Sample: Tech conference lunch" && e.date === today);
    const eventId = existing?._id ?? await createEvent({ name: "Sample: Tech conference lunch", venue: "Main hall", date: today, goodForMinutes: 45,
      items: [{ item: "Tacos", ordered: 400 }, { item: "Sandwiches", ordered: 120 }] });
    await start({ eventId, sample: true });
  });
  return (
    <Sheet open={open} onClose={onClose} title="Account">
      <div className="flex flex-col gap-4 pb-2">
        <p className="text-muted">{user?.primaryEmailAddress?.emailAddress}</p>
        {live ? <Button variant="secondary" full onClick={() => run(() => endRescue({ rescueId: live.rescue._id }))}>End this rescue now</Button> : null}
        <Link href="/settings" onClick={onClose} className="flex h-12 items-center gap-3 rounded-[var(--radius-control)] bg-card px-4 font-semibold"><Settings size={20} /> Settings</Link>
        <section className="flex flex-col gap-2 rounded-[var(--radius-card)] bg-card p-4" aria-label="Demo tools">
          <h3 className="font-semibold">Demo tools</h3>
          <p className="text-sm text-muted">For trying the app. Nothing here calls anyone.</p>
          {!live ? <Button variant="secondary" onClick={sampleRescue}>Demo: start a sample rescue</Button> : null}
          {live ? <Button variant="secondary" onClick={() => run(() => fastForward({ rescueId: live.rescue._id }))}>Demo: end the safe window in 1 minute</Button> : null}
          <ErrorLine text={error} />
        </section>
        <Button variant="ghost" className="self-start" onClick={() => signOut({ redirectUrl: "/" })}>Sign out</Button>
      </div>
    </Sheet>
  );
}
