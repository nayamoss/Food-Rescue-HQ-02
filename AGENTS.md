# AGENTS.md

Instructions for coding agents working in this repo. Read this, then `lib/rescueRules.ts` and `docs/features/real-app-rebuild/design.md`, before changing code. Humans start at `README.md`.

## What this app is

Food Rescue HQ: an organiser reports leftover event food (photo, voice or text), the app calls nearby nonprofits (first yes wins), then calls a volunteer to carry it. Only a confirmed delivery counts as rescued. Mobile first: every screen is designed at 375px first.

## Stack

Next.js 15 on a Cloudflare Worker (`@opennextjs/cloudflare`), Cloudflare D1, Clerk v7, OpenAI (only provider), Twilio via fetch, Tailwind 4. Package manager: pnpm (1-day minimum release age; run `pnpm audit` after adding anything).

## Rules that must not break

- **Org isolation.** Every store function starts with `requireMember(db, userId)`. `userId` comes from Clerk `auth()` only; `orgId` comes from the `members` table only. Never accept either from a request body. Rows read by id go through `owned()`.
- **Roles live in the database** (`members.role`). Never an env var or hardcoded list.
- **Phones never reach the browser.** API responses carry `phoneSet` and `phoneLast4` only. No phone in feed text, errors or logs.
- **Paid calls are guarded.** Every OpenAI call goes through `aiGuard` (sign-in, 10 per minute per user, daily cap). Every Twilio dial goes through `reserve(..., "call")`. Only `+1` numbers stored on the org are dialed.
- **Twilio webhooks** (`/api/twilio/voice/*`) verify `X-Twilio-Signature` before anything else.
- **Volunteer links** are random, hashed, expiring tokens. A token shows one job only.
- **No fake progress.** A real rescue refuses to alert when Twilio is not set up. Demo replies only work on sample rescues and are labelled Demo.
- **Rescue writes** go through `withRescue` (load, run a rule, save in one batch with the version lock). Do not write lots/offers/volunteer status directly.
- **Schema changes** are new files in `migrations/`. Ask Naya before applying anything to the remote database.
- **UI:** shared primitives in `components/ui.tsx`; no borders, shadows, gradients, dividers or blue; 44px tap targets; plain-language errors next to the control that failed.

## Check your work

```bash
pnpm test && pnpm typecheck
pnpm db:migrate:local && pnpm preview     # real Workers runtime + local D1 on :3087
```

Then walk the flow in a browser at 375, 768 and 1280 px: onboarding, add nonprofit and volunteer, sample rescue from the account menu, report, alert, demo replies, delivered summary, volunteer link page. Tests passing is not enough.

## Branches and deploys

- Work on a feature branch in your own worktree, merge to `dev` when browser-verified. Never push to `main` unless Naya says so.
- Never deploy without Naya asking in the conversation. Deploy steps are in README.
- Never commit `.env*` or `.dev.vars`.
