# Rebuild security: Requirements

**Type:** Security
**Status:** In Review
**Priority:** Critical
**Last Updated:** 2026-12-07

## Problem Statement

The legacy app was public with no protection and was taken offline on 2026-12-07. Found in the code:

| Gap | Evidence |
|---|---|
| No login: anyone with the URL can read and change everything | `artifacts/api-server/server.js` registers every `/api/*` route with no auth check (lines ~75-150) |
| Anyone can spend OpenAI usage | `/api/estimate` (`lib/estimate.js:123`, 25 MB body at :122), `/api/agent/message` and `/explain` (`lib/agent.js:273,309`), `/api/quick` (`lib/quick.js:141`), `/api/transcribe` (`lib/transcribe.js:139`); no caps or rate limits |
| Anyone can trigger real Twilio calls | `/api/outreach/places`, `/api/offers/:id/call`, `/api/volunteers/:id/connect` (`lib/connect.js:62`) |
| Twilio webhooks accept forged posts | `lib/voice.js:54,74,104,113` and `lib/sms.js:121` never check `X-Twilio-Signature`; anyone can "press 1" for any offer |
| Volunteer page has no credential | `public/v.html:54` reads the whole `/api/state`; `/v/:id` uses the volunteer id as the only "secret" |
| Server listens on all interfaces | `server.js` `app.listen(port, "0.0.0.0")` |

The rebuild (`../real-app-rebuild/`) must ship with all of these closed. This item defines the security layer; it is built in the same pass.

## Functional Requirements

- FR-001: Every app page requires a Clerk session (Next.js middleware). Public routes only: `/` landing, `/v/[token]`, Clerk routes handled by Clerk components.
- FR-002: Every Convex query, mutation and public action calls one guard, `requireMember(ctx)`, which derives `userId` from `ctx.auth.getUserIdentity().subject` and `orgId` from the `members` table. `orgId` is never a function argument. Roles live in `members.role`; no env-var or hardcoded admin lists.
- FR-003: Every Convex HTTP route under `/twilio/*` rejects with 403 unless `X-Twilio-Signature` is valid for `TWILIO_AUTH_TOKEN`, the exact public URL and the POST params.
- FR-004: Volunteer links are random, single-purpose, expiring tokens; only a SHA-256 hash is stored. A token reveals one job and allows only accept / decline / delivered for that job.
- FR-005: Daily caps per org and a global daily cap across all orgs for: photo estimates, agent messages, quick reports, transcriptions, outbound calls. Cap checked and reserved before the provider call. Reaching a cap returns a plain message, never a crash.
- FR-006: Per-user burst limit: max 10 AI requests per minute.
- FR-007: Outbound calls only to US numbers (`+1`) stored on the caller's own org (places, volunteers, coordinator). Never to a number supplied in the request.
- FR-008: Uploads (photos, audio) go to Convex storage, are size-checked (≤ 2 MB each) and deleted after use.
- FR-009: Phone numbers never leave the server: masked as `phoneSet` + `phoneLast4`; never in feed text, errors or logs.
- FR-010: Legacy app stays offline until deleted; launchd agents stay disabled.

## Non-Functional Requirements
- NFR-001: Secrets only in Convex env / Worker secrets; `.env.example` lists names only.
- NFR-002: Every guard and cap has a test.

## Out of Scope
- SOC2-style audit logging.
- Paid plans and billing-based limits.

## Success Metrics
- All checks in plan.md S-T050 pass on the deployed app.
- Zero OpenAI or Twilio usage that cannot be attributed to a signed-in member's org in the `usage` table.
