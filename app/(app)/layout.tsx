"use client";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { useData } from "@/lib/api";
import type { ActiveView, Mine } from "@/lib/types";
import { AppShell } from "@/components/AppShell";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const mine = useData<Mine | null>("orgs/mine").data;
  const path = usePathname();
  const router = useRouter();
  const needsOrg = mine !== undefined && mine !== null && !mine.org;
  useEffect(() => {
    if (needsOrg && path !== "/onboarding") router.replace("/onboarding");
    if (mine?.org && path === "/onboarding") router.replace("/rescue");
  }, [needsOrg, mine, path, router]);
  if (path === "/onboarding") return <>{children}</>;
  if (!mine?.org) return <Loading />;
  return <Shell>{children}</Shell>;
}

function Shell({ children }: { children: React.ReactNode }) {
  const view = useData<ActiveView | null>("rescues/active", 15000).data;
  return <AppShell live={Boolean(view?.rescue.open)}>{children}</AppShell>;
}

function Loading() {
  return <div className="flex min-h-dvh items-center justify-center text-muted" aria-busy="true">Loading…</div>;
}
