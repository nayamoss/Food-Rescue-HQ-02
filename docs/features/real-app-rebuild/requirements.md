# Real app rebuild: Requirements

**Type:** Feature
**Status:** In Review
**Priority:** High
**Last Updated:** 2026-12-07

## Problem Statement

Food Rescue HQ is a hackathon build: one Express server on Naya's Mac (`artifacts/api-server/server.js`), one global JSON file shared by everyone who opens the URL (`data/state.json`), no accounts, and a 1,418-line vanilla JS UI (`public/rescue-chat.js`). Naya, 2026-12-07: "its not even close to a real app horrible ui etc etc someone can use up my ai usage". The live site was taken offline the same day.

Naya chose (2026-12-07, in thread) to rebuild it on the same stack as her other Namos apps: Next.js on Cloudflare Workers (`@opennextjs/cloudflare`), Clerk, Convex, Tailwind, OpenAI SDK. The rebuild keeps the rescue behaviour in `docs/CONTRACT.md` and the design direction in `docs/design-brief.md`, and adds accounts, organisations, a real database, hosting that does not depend on the Mac, and the security work in `../rebuild-security/`.

## User Stories

**As an** event organiser **I want to** sign in and see only my organisation's events, nonprofits and volunteers **so that** nobody else can read or change them.
- GIVEN I am signed out WHEN I open any app page THEN I am sent to Clerk sign-in.
- GIVEN I belong to org A WHEN I load Events THEN I never see org B's events, in the UI or through Convex.

**As an** organiser at the end of an event **I want to** photograph or say what is left and confirm it in one tap **so that** nonprofits are called within a minute.
- GIVEN an event exists WHEN I take a photo THEN an estimate appears as one sentence ("About 100 tacos and 6 sandwiches") with **Yes, alert nonprofits** and **Fix**.
- GIVEN I tap Yes WHEN nonprofits with phones exist THEN calls start and the thread shows one line per nonprofit with its status.

**As a** volunteer **I want to** open a link from my call and tap Delivered **so that** the rescue is recorded without an account.
- GIVEN I have a valid volunteer link WHEN I open it THEN I see only my own job (pickup, drop-off, deadline) and Accept / Decline / Delivered.
- GIVEN the link is expired or for another job THEN I see "This link has expired. Call the organiser." and nothing else.

**As an** organiser **I want to** manage events, nonprofits and volunteers on their own screens **so that** the rescue thread only shows the rescue.

## Functional Requirements

- FR-001: Clerk sign-in; every app route except `/v/[token]`, Twilio webhooks, and the marketing landing page requires a signed-in user.
- FR-002: Organisations: a user creates an org on first sign-in (name only); every record carries `orgId`; membership and role (`owner` | `member`) live in a Convex `members` table. No env-var or hardcoded admin lists.
- FR-003: All rescue rules from `docs/CONTRACT.md` are preserved: lots, two-stage voice outreach (first nonprofit yes wins, 10-minute window), volunteer re-offer on decline, delivery confirmation as the only "rescued", summary.
- FR-004: Photo estimate, quick sentence report, agent event questions, match explanation and speech-to-text use the `openai` npm SDK (OpenAI only), server-side in Convex actions, behind the caps in `../rebuild-security/`.
- FR-005: Twilio voice calls (stage 1 nonprofits, stage 2 volunteers, inbound call-back, coordinator bridge) run from Convex HTTP actions + actions. SMS stays off unless `SMS_ENABLED=true`.
- FR-006: Phones are never sent to the browser: queries return `phoneSet` and `phoneLast4` only.
- FR-007: Navigation and screens follow `design.md` (Rescue, Events, Nonprofits, Volunteers; account drawer; demo tools only in the drawer and labelled).
- FR-008: Live updates through Convex reactive queries (replaces `/api/stream`).
- FR-009: Hosted as a Cloudflare Worker with a custom domain; manual deploys only (`npx opennextjs-cloudflare build && npx wrangler deploy`), no git-triggered deploys.

## Non-Functional Requirements

- NFR-001: Works at 375px, 768px and 1280px; 44px tap targets on phones.
- NFR-002: From photo taken to "Calling N nonprofits" in under 30 seconds on 4G.
- NFR-003: No secrets in code; every new env var in `.env.example`.
- NFR-004: Each Convex function checks org membership via one shared guard.

## Out of Scope

- Native mobile apps.
- Billing / paid plans.
- Migrating today's `data/state.json` (it holds seed data and test runs only; start clean).
- SMS as a default channel.
- Inviting other organisers to an org (owner only in v1; `members` table is ready for it).

## Success Metrics

- A full rescue (event, photo, confirm, nonprofit says yes by keypress, volunteer accepts, volunteer taps Delivered, summary) completes on the deployed Worker with real Twilio calls to Naya's own phone.
- Signed-out requests to any app route or Convex function return sign-in or "Not signed in".
- `app-shell-audit` and `design-rules` checks pass at 375 / 768 / 1280.
