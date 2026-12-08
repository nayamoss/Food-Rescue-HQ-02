# Rebuild security: Implementation Plan

Built inside the rebuild (`../real-app-rebuild/plan.md`); T-numbers here are referenced there as S-T.

## Phase 1: Identity and tenancy
- [ ] T001: `convex/lib/auth.ts` (`requireUser`, `requireMember`) + `internal.lib.authQueries.member` for actions.
- [ ] T002: Use `requireMember` as the first line of every public Convex function; org check on every doc read by id.
- [ ] T010: `middleware.ts` with Clerk, public routes `/` and `/v/(.*)` only.

## Phase 2: Spend controls
- [ ] T020: `usage` table + `convex/lib/caps.ts` `reserve`; called before every OpenAI request and every Twilio dial.
- [ ] T021: Install `@convex-dev/rate-limiter`, `convex/convex.config.ts`, `aiPerUser` rule in every AI action.
- [ ] T022: Upload size/type checks and deletion after use.
- [ ] T023: Dialing rules (own-org numbers, `+1` only).

## Phase 3: Webhooks and links
- [ ] T030: `convex/lib/twilio.ts` `verifyTwilio` + 403 on every `/twilio/*` route.
- [ ] T040: `volunteerLinks` table + `convex/volunteerLink.ts` (`view`, `respond`, internal create/revoke).

## Phase 4: Frontend UI
### UI Spec
- Landing `/`: product sentence + **Sign in** (`SignInButton`, primary).
- Inline error line (`text-sm text-urgent`) under the photo step, composer and confirm card showing the exact cap/limit message from design.md.
- Volunteer page expired state: "This link has expired. Call the organiser." and no buttons.
### Tasks
- [ ] T045: Landing + sign-in button.
- [ ] T046: Render `ConvexError` messages inline in the three places above.

## Phase 5: Verify
- [ ] T050: Tests (vitest + `convex-test`): signed-out call → "Not signed in."; user of org B reading org A's event id → "Not found."; `reserve` throws at cap and increments both rows; `verifyTwilio` accepts Twilio's documented example and rejects a changed param; expired/revoked token → expired.
- [ ] T051: Browser: signed out → app URL redirects to sign-in; `curl -X POST {CONVEX_SITE_URL}/twilio/voice/answer` without signature → 403; set `CAP_ESTIMATE_PER_ORG=1`, take two photos → second shows the cap message.
- [ ] T052: Naya (dashboard only she can do): Clerk sign-ups Restricted, Twilio geo permissions US only, OpenAI project budget limit.

## Verification Checklist
- [ ] Every requirement FR-001..FR-010 has a passing test or browser check
- [ ] No Convex function without `requireMember` except `volunteerLink.*` and http routes (grep check)
