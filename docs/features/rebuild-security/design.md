# Rebuild security: Technical Design

Applies to the stack in `../real-app-rebuild/design.md`. Procedure reference: the `managed-ai-guardrails` and `token-fraud-guardrails` skills.

## Database / Schema

### Current
None (legacy JSON file, `artifacts/api-server/lib/core.js:48`).

### Add to `convex/schema.ts`

```ts
volunteerLinks: defineTable({
  orgId: v.id("orgs"), offerId: v.id("offers"), volunteerId: v.id("volunteers"),
  tokenHash: v.string(),          // hex SHA-256 of the raw token; raw token never stored
  expiresAt: v.number(),          // rescue deadline + 2 hours
  revokedAt: v.optional(v.number()),
}).index("by_token_hash", ["tokenHash"]).index("by_offer", ["offerId"]),

usage: defineTable({
  scope: v.union(v.literal("org"), v.literal("global")),
  orgId: v.optional(v.id("orgs")),  // set when scope === "org"
  day: v.string(),                  // "YYYY-MM-DD" in America/New_York
  kind: v.union(v.literal("estimate"), v.literal("agent"), v.literal("quick"), v.literal("transcribe"), v.literal("call")),
  count: v.number(),
}).index("by_scope_org_day_kind", ["scope", "orgId", "day", "kind"]),
```

Migration: new tables, created with the rest of the rebuild schema. Needs Naya's confirmation with the rest.

## Backend

### Guard: `convex/lib/auth.ts`
```ts
export async function requireUser(ctx): Promise<{ userId: string }>
  // identity = await ctx.auth.getUserIdentity(); if (!identity) throw new ConvexError("Not signed in.")
  // return { userId: identity.subject }
export async function requireMember(ctx, opts?: { role?: "owner" }): Promise<{ userId: string; orgId: Id<"orgs">; role: "owner" | "member" }>
  // m = await ctx.db.query("members").withIndex("by_user", q => q.eq("userId", userId)).unique()
  // if (!m) throw new ConvexError("No organisation yet.")
  // if (opts?.role === "owner" && m.role !== "owner") throw new ConvexError("Only the owner can do that.")
```
Actions cannot use `ctx.db`: actions call `internal.lib.authQueries.member` (internalQuery wrapping `requireMember`) first. Every record read by id is checked `doc.orgId === orgId`, else throw "Not found." (never reveal it exists).

### Clerk middleware: `middleware.ts`
`clerkMiddleware` with `createRouteMatcher(["/", "/v/(.*)"])` as public; everything else `auth.protect()`. Matcher excludes `_next` and static files (copy namosdesk's matcher).

### Caps: `convex/lib/caps.ts`
```ts
export const CAPS = {  // per org per day; overridable by Convex env CAP_<KIND>_PER_ORG
  estimate: 40, agent: 200, quick: 40, transcribe: 150, call: 60 };
export const GLOBAL_CAPS = {  // all orgs per day; env CAP_<KIND>_GLOBAL
  estimate: 300, agent: 1500, quick: 300, transcribe: 1000, call: 400 };
export const reserve = internalMutation({ args: { orgId: v.id("orgs"), kind }, handler })
  // reads/creates org row and global row for today; if either count >= cap: throw ConvexError(CAP_MESSAGE[kind]); else both count += 1
```
Messages: estimate "Today's limit for photo estimates is reached. Count by hand." · agent/quick "Today's limit for the assistant is reached. Type the details instead." · transcribe "Today's limit for voice is reached. Type instead." · call "Today's limit for calls is reached. Call the nonprofit yourself."
Every action in `convex/ai.ts` and every Twilio dial in `convex/calls.ts` calls `ctx.runMutation(internal.lib.caps.reserve, …)` before the provider request. A failed provider call does not refund (prevents retry loops).

### Burst limit
Install `@convex-dev/rate-limiter` (Convex component; add to `convex/convex.config.ts`). Rule `aiPerUser: { kind: "token bucket", rate: 10, period: MINUTE, capacity: 10 }`, keyed by `userId`, checked in every `convex/ai.ts` action before `reserve`. Message: "Slow down a moment and try again."

### Twilio signature: `convex/lib/twilio.ts`
```ts
export async function verifyTwilio(request: Request, params: URLSearchParams): Promise<boolean>
  // url = process.env.CONVEX_SITE_URL + new URL(request.url).pathname + new URL(request.url).search
  // data = url + [...params.keys()].sort().map(k => k + params.get(k)).join("")
  // expected = base64(HMAC-SHA1(TWILIO_AUTH_TOKEN, data)) via crypto.subtle
  // constant-time compare with request.headers.get("X-Twilio-Signature")
```
First line of every `/twilio/*` httpAction in `convex/http.ts`: `if (!(await verifyTwilio(req, params))) return new Response("Forbidden", { status: 403 })`. Missing `TWILIO_AUTH_TOKEN` → 503 "Calls are not set up."

### Dialing rules: `convex/calls.ts`
Only dial phones loaded from the org's own `places`, `volunteers` or `orgs.coordinatorPhone`, matching `^\+1[2-9]\d{9}$`. Never accept a phone number as an action argument. Naya also sets Twilio Voice geo permissions to US only (dashboard).

### Volunteer links: `convex/volunteerLink.ts`
- Create (internal, when a volunteer accepts): raw token = 32 random bytes base64url (`crypto.getRandomValues`), store `tokenHash`; URL `${PUBLIC_SITE_URL}/v/${token}`. Sent only by SMS when `SMS_ENABLED=true`; otherwise the call script tells the volunteer to call back.
- `view({ token })` / `respond({ token, action })`: hash token, look up `by_token_hash`, reject if missing, revoked or expired ("This link has expired. Call the organiser."). Return only the fields listed in the rebuild design. Revoke all links of an offer when it is reassigned or delivered.

### Uploads
`ai.generateUploadUrl` is member-only and capped by the burst limiter. Actions read storage metadata, reject `size > 2_000_000` or wrong content type (`image/jpeg|png|webp|heic`, `audio/webm|mp4|mpeg|ogg|wav`), and `ctx.storage.delete` after use.

### Legacy server
Stays offline. `launchctl` agents `site.namosdemos.foodhq.app` and `.tunnel` remain disabled; removed in rebuild T050. Do not re-enable to "test something".

## Frontend
- Clerk `<SignIn />` via Clerk's hosted/modal flow (no custom sign-in page per Naya's convention of no dedicated /sign-in routes; use `SignInButton` on the landing).
- Cap and limit errors from Convex (`ConvexError` data string) render inline where the action was taken (photo step, composer, confirm card), `text-sm text-urgent`, never a toast only.
- Volunteer page expired state: see rebuild design.

## State / Data Flow
Client → Convex function → `requireMember` → (AI/calls) rate limiter → `caps.reserve` → provider → result. Twilio → `/twilio/*` → `verifyTwilio` → internal mutation keyed by offer id from the signed URL query.

## Auth / Permissions
| Surface | Who | Check |
|---|---|---|
| App pages | Signed-in members | Clerk middleware + `requireMember` in data |
| Org settings, remove org data | Owner | `requireMember(ctx, { role: "owner" })` |
| `/v/[token]` | Holder of a valid link | token hash lookup + expiry |
| `/twilio/*` | Twilio | signature |
| Landing `/` | Public | none, static |

## Edge Cases & Error States
| Scenario | Handling |
|---|---|
| Signed-in user without org calls any function | "No organisation yet." → client redirects to /onboarding |
| Id from another org | "Not found." |
| Cap reached mid-outreach (call cap) | Remaining offers marked skipped, HQ row with the call-cap message |
| Twilio retries a webhook | Mutations idempotent on (offerId, status) |
| Clock day boundary | `day` computed in America/New_York |
| Token for a reassigned offer | Revoked → expired message |
| Clerk session expires mid-rescue | Convex returns "Not signed in."; client shows sign-in, state is server-side so nothing is lost |

## Technical Decisions
| Decision | Choice | Rationale |
|---|---|---|
| Login | Clerk (not Cloudflare Access) | Same as other Namos apps; per-org data |
| Caps storage | Convex `usage` table | Atomic with mutations; no extra service |
| Sign-ups | Clerk "Restricted" mode until Naya opens them | Stops strangers creating orgs to burn caps |

## Dependencies
Naya: Clerk sign-up mode Restricted; Twilio geo permissions US only; OpenAI project monthly budget limit.

## Risks & Mitigations
| Risk | Mitigation |
|---|---|
| Wrong public URL breaks signature check | Use `CONVEX_SITE_URL` exactly as configured on the Twilio number; test with a real call before shipping |
| Caps too low for a real event | Env overrides per kind without a deploy of code |
