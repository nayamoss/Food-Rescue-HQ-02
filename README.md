# Food Rescue HQ

Food Rescue HQ helps an event organiser get leftover food to people who can use it before it goes bad.

The organiser says or photographs what is left. The app calls nearby nonprofits, gives the food to the first one that says yes, then calls a volunteer to carry it there. The rescue counts as done only when the volunteer confirms the drop-off.

Live at https://foodhq.namosdemos.site (sign-ups are invite-only). Next steps are in [docs/ROADMAP.md](docs/ROADMAP.md).

## How a rescue works

1. **Event.** The organiser adds the event: name, venue, date, what was ordered, how long the food stays safe.
2. **What is left.** They take a photo, or say or type one sentence such as "About 100 tacos and 10 sandwiches left". The app shows a confirm card before anyone is called.
3. **Nonprofits.** Every nonprofit that takes that kind of food and has a phone is called at once: press 1 to take it, 2 to pass. The first yes wins. No yes within 10 minutes means the food is unclaimed.
4. **Volunteers.** As soon as a nonprofit says yes, the first free volunteer with a phone is called with the pickup and drop-off. If they decline, the next one is called.
5. **Delivered.** The volunteer confirms by calling back and pressing 1, or by tapping Delivered on their job link. The organiser sees a summary.

A **sample rescue** (account menu, Demo tools) runs the same flow with demo buttons instead of real calls.

## Stack

- Next.js 15 (App Router) running as a Cloudflare Worker through `@opennextjs/cloudflare`
- Cloudflare D1 (SQLite) for data: schema in `migrations/`
- Clerk for sign-in (`@clerk/nextjs` v7)
- OpenAI for photo estimates, one-sentence reports and voice (only provider)
- Twilio for calls (fetch only, no SDK)
- Tailwind CSS 4, mobile first

## Run it locally

Requirements: Node 24 and pnpm.

```bash
pnpm install
cp .env.example .env.local          # NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
# put CLERK_SECRET_KEY and PUBLIC_SITE_URL=http://localhost:3087 in .dev.vars
pnpm db:migrate:local               # creates the local D1 database
pnpm preview                        # builds the Worker and serves it on http://localhost:3087
```

`pnpm preview` runs the real Cloudflare runtime with a local copy of D1, so nothing touches the cloud. Without OpenAI or Twilio keys the app still runs: photo estimates and voice say they are not set up, typed reports use a plain parser, and real rescues refuse to alert anyone (use a sample rescue).

## Tests

```bash
pnpm test        # rescue rules + data layer and security checks against the real schema (node:sqlite)
pnpm typecheck
```

## Deploy (only when Naya asks)

```bash
pnpm db:migrate:remote              # only when migrations/ has a new file
pnpm cf:deploy                      # scripts/deploy.sh: builds without the dev Clerk key, then deploys
```

Production setup (done 2026-12-08): Worker `food-rescue-hq` on the custom domain foodhq.namosdemos.site; D1 `food-rescue-hq`; Clerk production instance on clerk.foodhq.namosdemos.site (invite-only, email sign-in, Google off); secrets `CLERK_SECRET_KEY` and `TWILIO_*` set with `wrangler secret put`; the Twilio number's voice webhook is `POST https://foodhq.namosdemos.site/api/twilio/voice/inbound`. OpenAI secrets are not set yet (#8). Nothing deploys automatically.

To let someone in: Clerk dashboard → Food Rescue HQ → Production → Users → Invitations.

## Where things are

| Path | What is there |
|---|---|
| `app/(app)/` | Signed-in screens: rescue, events, nonprofits, volunteers, settings, onboarding |
| `app/v/[token]/` | Volunteer job page (no sign-in; the link is the credential) |
| `app/api/[...path]/route.ts` | The whole API and the Twilio webhooks |
| `lib/rescueRules.ts` | Rescue rules as pure functions (matching, first yes wins, volunteers, delivery, summary) |
| `lib/server/store.ts` | All database reads and writes, auth guard, caps, rate limit, volunteer links |
| `lib/server/twilio.ts`, `calls.ts`, `ai.ts` | Twilio, outbound calls, OpenAI |
| `components/` | Shared UI primitives, app shell, rescue screen |
| `migrations/` | D1 schema |
| `legacy/` | The old Express app, kept for reference until the new one ships |

## More docs

- [AGENTS.md](AGENTS.md): rules for coding agents.
- [docs/features/real-app-rebuild/](docs/features/real-app-rebuild/requirements.md) and [docs/features/rebuild-security/](docs/features/rebuild-security/requirements.md): the plan.
- [docs/CONTRACT.md](docs/CONTRACT.md): the original rescue rules (the legacy API; the rules still apply).
- [docs/ROADMAP.md](docs/ROADMAP.md): what is next, in order.
- [DECISIONS.md](DECISIONS.md): what was decided, when, and by whom.

## License

Copyright (c) 2026 Naya Moss. All rights reserved. The code is public to view only; using, copying, hosting or building on it needs written permission. See [LICENSE](LICENSE).
