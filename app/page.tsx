import { SignInButton } from "@clerk/nextjs";
import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { Zap } from "lucide-react";

export default async function Landing() {
  const { userId } = await auth();
  if (userId) redirect("/rescue");
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[var(--container-app)] flex-col justify-between gap-10 px-4 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[max(2rem,env(safe-area-inset-top))]">
      <span aria-hidden className="flex h-11 w-11 items-center justify-center rounded-[10px] bg-ink text-white"><Zap size={22} /></span>
      <div className="flex flex-col gap-4">
        <h1 className="font-display text-4xl font-semibold leading-tight">Get leftover event food to people who need it, before it goes bad.</h1>
        <p className="text-lg text-muted">Take a photo of what&apos;s left. Food Rescue HQ calls the nonprofits near you, gives it to the first one that says yes, then calls a volunteer to carry it there.</p>
      </div>
      <SignInButton mode="modal" forceRedirectUrl="/rescue">
        <button type="button" className="h-14 w-full rounded-[8px] bg-ink text-[17px] font-semibold text-white">Sign in</button>
      </SignInButton>
    </main>
  );
}
