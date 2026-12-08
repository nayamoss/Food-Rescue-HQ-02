# Real app rebuild: Implementation Plan

Build `../rebuild-security/` in the same pass; its tasks are referenced as S-tasks. Do not deploy anything without Naya asking. Convex schema needs her confirmation before the first `npx convex deploy`.

## Phase 0: Decisions only Naya can make (blocking)
- [ ] T000: Convex team: naya-moss or Namos Labs (ask, never assume).
- [ ] T001: Custom domain for the Worker (suggest `foodhq.namosdemos.site`, reusing the hostname; the Cloudflare tunnel record must be removed first).
- [ ] T002: Clerk application: new app "Food Rescue HQ" (recommended) vs reuse.

## Phase 1: Foundation
- [ ] T010: `git mv artifacts public server.js scripts legacy/`; keep `legacy/` runnable with `PORT=3000 node legacy/server.js` for reference.
- [ ] T011: Scaffold Next 15 App Router + TypeScript + Tailwind 4 at repo root, matching `namosdesk-webapp` versions (`next@^15.5`, `@opennextjs/cloudflare@^1.20`, `wrangler@^4`, `@clerk/nextjs@^6.35`, `convex@^1.45`, `openai@^6.8`, `zod@^4`, `lucide-react`). Copy `open-next.config.ts` and `wrangler.jsonc` shape from namosdesk, `workers_dev: false`.
- [ ] T012: Clerk + Convex providers, `middleware.ts` (S-T010), `convex/auth.config.ts` copied from namosdesk.
- [ ] T013: `convex/schema.ts` exactly as design.md plus security tables. Get Naya's OK, then `npx convex dev`.
- [ ] T014: `.env.example`: `NEXT_PUBLIC_CONVEX_URL`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`; Convex env (set with `npx convex env set`): Clerk issuer var as in namosdesk, `OPENAI_API_KEY`, `OPENAI_VISION_MODEL`, `OPENAI_AGENT_MODEL`, `OPENAI_TRANSCRIBE_MODEL`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`, `PUBLIC_SITE_URL`, `CONVEX_SITE_URL`, `VOLUNTEER_LINK_SECRET`, `SMS_ENABLED`, cap vars from security design.

## Phase 2: Rescue rules (backend, no UI)
- [ ] T020: Port matching, lot status, steps labels, summary from `legacy/artifacts/api-server/lib/core.js` into pure functions in `convex/lib/rescueRules.ts`.
- [ ] T021: Port every case in `legacy/artifacts/api-server/lib/core.selftest.mjs` into `convex/lib/rescueRules.test.ts` (vitest). All pass before Phase 3.
- [ ] T022: `convex/orgs.ts`, `events.ts`, `places.ts`, `volunteers.ts` (CRUD + validation + masking), all through `requireMember` (S-T001).
- [ ] T023: `convex/rescues.ts` (`active`, `start`, `confirmReport`, `alertNonprofits`, `end`, `postUpdate`) + `convex/crons.ts`.
- [ ] T024: `convex/ai.ts` (port prompts from `legacy/.../lib/estimate.js`, `agent.js`, `quick.js`, `transcribe.js`; `openai` SDK; `assertWithinCap` first, S-T020).
- [ ] T025: `convex/calls.ts` + `convex/http.ts` (port call scripts and TwiML from `legacy/.../lib/voice.js`, `connect.js`; signature check S-T030; signed volunteer links S-T040).

## Phase 3: Frontend UI (required)

### UI Spec
Every element is specified in design.md "Frontend". Summary of what must exist and be clickable:
- Shell: top bar (logo, title, account button), bottom tabs (Rescue, Events, Nonprofits, Volunteers) under 1024px; sidebar + status column at 1024px+; account drawer with Settings, Shortcuts, Demo tools (each labelled Demo), Sign out; hotkeys.
- Onboarding: org name field, **Create organisation**, error "Name is required."
- Rescue: empty state with event list + **Start rescue**; countdown bar; thread; photo step (camera primary, gallery, count by hand, loading, error); confirm card (**Yes, alert nonprofits**, **Fix** with steppers, no-phone note + link); outreach card (dot + text rows, "First yes gets it."); summary card (**Start a new rescue**); composer (mic idle/recording/processing, text, send, ≤3 chips, You echo); status sheet/column.
- Events / Nonprofits / Volunteers: list (search + **Add**), one-line rows, empty state, detail with Fields, Segmented, Stepper, DatePicker, **Save**, inline-confirm **Remove**, Volunteers **Call**.
- Settings: org name, coordinator phone (shows ••last4, **Remove number**), default safe window stepper, **Save**.
- Volunteer page `/v/[token]`: greeting, job card, Accept/Decline, Delivered, thank-you, expired.

### Tasks
- [ ] T030: `components/ui/*` primitives and `@theme` tokens (design.md). No border/shadow/gradient/divider anywhere; grep check in T060.
- [ ] T031: `components/shell/*` + hotkeys.
- [ ] T032: Onboarding + Settings.
- [ ] T033: Events, Nonprofits, Volunteers list + detail.
- [ ] T034: Rescue screen components, wired to `rescues.active` and actions; every loading, empty and error state in design.md Edge Cases.
- [ ] T035: Volunteer page.
- [ ] T036: Signed-out landing at `/`.

## Phase 4: Verify (local)
- [ ] T040: `npx convex dev` + `pnpm dev` on port 3000. Walk `USER_JOURNEY.md` end to end in a real browser at 375, 768, 1280. Twilio calls go to Naya's own phone only (her number in Settings and on one nonprofit and one volunteer).
- [ ] T041: Security checks S-T050 (signed-out access, cross-org access, forged Twilio post, bad volunteer token, cap reached).
- [ ] T042: Run `app-shell-audit` and `design-rules` checks; fix findings.

## Phase 5: Ship (only when Naya asks)
- [ ] T050: Remove the `foodhq` Cloudflare tunnel route and launchd plists (`~/Library/LaunchAgents/site.namosdemos.foodhq.*.plist`).
- [ ] T051: `npx convex deploy` (prod), `npx opennextjs-cloudflare build && npx wrangler deploy`, custom domain, Twilio number voice webhook → `{CONVEX_SITE_URL}/twilio/voice/inbound`.
- [ ] T052: Re-run T040 against the live URL. Then delete `legacy/`, update README/AGENTS.md/DECISIONS.md.

## Task Dependencies
T000-T002 → T013, T051. T020-T021 → T023. S-T001 → T022+. Phase 2 → Phase 3 wiring (UI primitives T030-T031 can start in parallel).

## Verification Checklist
- [ ] All acceptance criteria in requirements.md met
- [ ] Every element in the UI Spec visible and working in the browser
- [ ] All rescueRules tests pass; security checks pass
- [ ] README, AGENTS.md, DECISIONS.md updated for the new stack
