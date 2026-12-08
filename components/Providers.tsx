"use client";
// Clerk is provided in the root layout; nothing else needs a provider.
export function Providers({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
