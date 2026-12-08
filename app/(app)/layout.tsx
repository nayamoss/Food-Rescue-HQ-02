"use client";
import { useQuery } from "convex/react";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { api } from "@/convex/_generated/api";
import { AppShell } from "@/components/AppShell";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const mine = useQuery(api.orgs.mine);
  const path = usePathname();
  const router = useRouter();
  const needsOrg = mine !== undefined && mine !== null && !mine.org;
  useEffect(() => {
    if (needsOrg && path !== "/onboarding") router.replace("/onboarding");
    if (mine?.org && path === "/onboarding") router.replace("/rescue");
  }, [needsOrg, mine, path, router]);
  if (path === "/onboarding") return <>{children}</>;
  if (mine === undefined || mine === null || !mine.org) return <Loading />;
  return <Shell>{children}</Shell>;
}

function Shell({ children }: { children: React.ReactNode }) {
  const view = useQuery(api.rescues.active);
  return <AppShell live={Boolean(view?.rescue.open)}>{children}</AppShell>;
}

function Loading() {
  return <div className="flex min-h-dvh items-center justify-center text-muted" aria-busy="true">Loading…</div>;
}
