# Real app rebuild: Technical Design

Read first: `docs/CONTRACT.md` (rescue rules, statuses, call scripts), `docs/design-brief.md` (Pocket HQ direction, UI checklist), `../rebuild-security/design.md` (auth guard, caps, webhook checks). Reference app for stack patterns: `namosdesk-main/namosdesk-webapp` (Next 15 + `@opennextjs/cloudflare` + Clerk + Convex; see its `convex/auth.config.ts`, `wrangler.jsonc`, `open-next.config.ts`).

## Stack

| Layer | Choice | Version to pin |
|---|---|---|
| Framework | Next.js App Router | `next@^15.5` (match namosdesk) |
| Hosting | Cloudflare Worker via `@opennextjs/cloudflare` | `^1.20`, `wrangler@^4` |
| Auth | Clerk | `@clerk/nextjs@^6.35` |
| Data + server logic | Convex | `convex@^1.45` |
| Styling | Tailwind CSS 4 | `tailwindcss@^4.1` |
| AI | OpenAI SDK, Responses API + audio transcriptions | `openai@^6.8` (only provider; never Anthropic/Gemini) |
| Validation | zod | `zod@^4` |
| Calls | Twilio REST via `fetch` (no SDK, as today in `lib/voice.js:167`) | n/a |

Repo layout: rebuild in this repo. Move the current server to `legacy/` in the first commit (`git mv artifacts public server.js scripts legacy/`), keep it runnable for reference until parity, delete it in the last phase. New app at repo root: `app/`, `components/`, `convex/`, `lib/`.

## Database / Schema

### Current schema
No database. One JSON object (`artifacts/api-server/lib/core.js:48`): `{ event, report, places[], lots[], offers[], volunteers[], incident, feed[], settings: { coordinatorPhone } }`. Shapes are in `docs/CONTRACT.md` "State additions".

### New Convex schema (`convex/schema.ts`)

```ts
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

const kind = v.union(v.literal("prepared"), v.literal("packaged"), v.literal("drinks"));

export default defineSchema({
  orgs: defineTable({ name: v.string(), coordinatorPhone: v.optional(v.string()), defaultGoodForMinutes: v.number(), createdAt: v.number() }),
  members: defineTable({ orgId: v.id("orgs"), userId: v.string(), role: v.union(v.literal("owner"), v.literal("member")), createdAt: v.number() })
    .index("by_user", ["userId"]).index("by_org", ["orgId"]),
  events: defineTable({ orgId: v.id("orgs"), name: v.string(), venue: v.string(), date: v.string(), goodForMinutes: v.number(),
    items: v.array(v.object({ item: v.string(), ordered: v.number() })), notes: v.optional(v.string()), createdAt: v.number() })
    .index("by_org_date", ["orgId", "date"]),
  rescues: defineTable({ orgId: v.id("orgs"), eventId: v.id("events"),
    status: v.union(v.literal("reporting"), v.literal("outreach"), v.literal("resolved"), v.literal("expired")),
    deadline: v.number(), sample: v.boolean(), createdAt: v.number(), endedAt: v.optional(v.number()) })
    .index("by_org_status", ["orgId", "status"]).index("by_event", ["eventId"]),
  reportItems: defineTable({ orgId: v.id("orgs"), rescueId: v.id("rescues"), item: v.string(), unit: v.string(), ordered: v.optional(v.number()), left: v.number(),
    source: v.union(v.literal("manual"), v.literal("photo"), v.literal("photo_edited"), v.literal("voice")), confidence: v.optional(v.number()) })
    .index("by_rescue", ["rescueId"]),
  places: defineTable({ orgId: v.id("orgs"), name: v.string(), type: v.union(v.literal("shelter"), v.literal("kitchen"), v.literal("food bank")),
    distanceMiles: v.number(), capacity: v.number(), accepts: v.array(kind), address: v.optional(v.string()), phone: v.optional(v.string()), createdAt: v.number() })
    .index("by_org", ["orgId"]).index("by_org_name", ["orgId", "name"]),
  volunteers: defineTable({ orgId: v.id("orgs"), name: v.string(), phone: v.optional(v.string()), optedIn: v.boolean(),
    status: v.union(v.literal("ready"), v.literal("asked"), v.literal("accepted"), v.literal("on_the_way"), v.literal("dropped_off")), createdAt: v.number() })
    .index("by_org", ["orgId"]).index("by_org_name", ["orgId", "name"]).index("by_phone", ["phone"]),
  lots: defineTable({ orgId: v.id("orgs"), rescueId: v.id("rescues"), item: v.string(), unit: v.string(), portions: v.number(), kind,
    status: v.union(v.literal("proposed"), v.literal("calling_places"), v.literal("placed"), v.literal("unclaimed"), v.literal("delivered")),
    placeDeadline: v.optional(v.number()), winningOfferId: v.optional(v.id("offers")), updatedAt: v.number() })
    .index("by_rescue", ["rescueId"]),
  offers: defineTable({ orgId: v.id("orgs"), lotId: v.id("lots"), placeId: v.id("places"), volunteerId: v.optional(v.id("volunteers")), portions: v.number(),
    status: v.union(v.literal("proposed"), v.literal("calling"), v.literal("place_accepted"), v.literal("declined"), v.literal("taken"), v.literal("unclaimed"),
      v.literal("skipped"), v.literal("offered"), v.literal("accepted"), v.literal("picked_up"), v.literal("dropped_off")),
    declinedBy: v.array(v.id("volunteers")), updatedAt: v.number() })
    .index("by_lot", ["lotId"]).index("by_volunteer_status", ["volunteerId", "status"]),
  feed: defineTable({ orgId: v.id("orgs"), rescueId: v.id("rescues"), at: v.number(), text: v.string(),
    kind: v.union(v.literal("hq"), v.literal("you"), v.literal("call"), v.literal("error")) })
    .index("by_rescue_at", ["rescueId", "at"]),
  // Security tables (volunteerLinks, usage) are defined in ../rebuild-security/design.md and must be added in the same schema file.
});
```

### Migration
New Convex deployment, empty tables. No data migration (see requirements Out of Scope). Schema change needs Naya's confirmation before the first `npx convex deploy` (standing rule).

## Backend (Convex)

Every public query/mutation/action starts with `const { orgId, userId } = await requireMember(ctx)` from `convex/lib/auth.ts` (spec in `../rebuild-security/design.md`). Never accept `orgId` as an argument.

| File | Function | Type | Args | Returns |
|---|---|---|---|---|
| `convex/orgs.ts` | `mine` | query | `{}` | `{ org: { _id, name, coordinatorPhoneSet, coordinatorPhoneLast4, defaultGoodForMinutes } \| null, role }` |
| | `create` | mutation | `{ name: string }` (1-80 chars) | `Id<"orgs">`; inserts org + `members` row role `owner`. Fails if user already has a membership |
| | `update` | mutation | `{ name?: string, coordinatorPhone?: string \| null, defaultGoodForMinutes?: number }` | `null`; owner only |
| `convex/events.ts` | `list` | query | `{}` | events for org, newest date first, max 200 |
| | `get` | query | `{ id }` | event or null |
| | `create` / `update` / `remove` | mutation | event fields (`name` 1-120, `venue` 1-120, `date` `YYYY-MM-DD`, `goodForMinutes` 15-480, `items` 0-30) | id / null. `remove` fails with "This event has a rescue. End it first." if a rescue with status reporting/outreach exists |
| `convex/places.ts`, `convex/volunteers.ts` | `list`, `create`, `update`, `remove` | query/mutation | fields + validation exactly as CONTRACT.md "POST /api/places" / "POST /api/volunteers" | masked rows `{ ...fields, phoneSet, phoneLast4 }`, never `phone` |
| `convex/rescues.ts` | `active` | query | `{}` | the org's rescue with status reporting/outreach, with event, reportItems, lots (CONTRACT "Snapshot lots" shape), masked offers, summary, `journeyStep` |
| | `start` | mutation | `{ eventId, sample?: boolean }` | `Id<"rescues">`; one active rescue per org, else error "A rescue is already running." |
| | `confirmReport` | mutation | `{ rescueId, items: [{ item, unit, left, source, confidence? }] }` | builds lots + proposed offers (matching rules from `legacy/artifacts/api-server/lib/core.js`) |
| | `alertNonprofits` | mutation | `{ rescueId, offers?: [{ id, portions }] }` | sets offers `calling`, lot `placeDeadline = now + 10 min`, schedules `internal.calls.placeCalls` and `internal.rescues.checkPlaceTimeout` at the deadline |
| | `end` | mutation | `{ rescueId }` | resolved/expired + summary feed line |
| | `postUpdate` | mutation | `{ rescueId, text }` (1-280) | feed row kind `you` |
| `convex/ai.ts` | `generateUploadUrl` | mutation | `{}` | Convex storage upload URL (member only) |
| | `estimatePhoto` | action | `{ rescueId, storageIds: Id<"_storage">[] }` (1-4 photos; client resizes to 1600px JPEG ≤ 2 MB each before upload; deleted after estimating) | `{ items: [{ item, count, unit, confidence, note }], unreadable }`; calls `assertWithinCap` first |
| | `quickReport` | action | `{ text }` (1-500) | creates event if none + report; returns `{ rescueId }` |
| | `agentMessage`, `explainMatch` | action | as `legacy/.../lib/agent.js:273,309` | `{ reply }` |
| | `transcribe` | action | `{ storageId, mime }` (recording uploaded via `generateUploadUrl`, ≤ 2 MB, ≤ 60 s; deleted after) | `{ text }` |
| `convex/calls.ts` | `placeCalls` | internalAction | `{ offerIds }` | dials via Twilio; callback URLs carry a signed `offerToken` |
| | `connectVolunteer` | action | `{ volunteerId }` | rings org coordinator phone then bridges (port of `legacy/.../lib/connect.js`) |
| `convex/http.ts` | `POST /twilio/voice/offer`, `/answer`, `/inbound`, `/delivered`, `/bridge` | httpAction | Twilio form posts | TwiML; every route verifies `X-Twilio-Signature` first |
| `convex/volunteerLink.ts` | `view` | query | `{ token }` | `{ volunteerFirstName, item, portions, pickup: venue, dropoff: { name, address }, deadline, status } \| { expired: true }` (no auth; token is the credential) |
| | `respond` | mutation | `{ token, action: "accept" \| "decline" \| "delivered" }` | same shape as `view` |
| `convex/crons.ts` | `expireRescues` | cron every 1 min | | expires rescues past deadline, unclaims lots past `placeDeadline` |

Matching, lot status, `steps[]` labels and summary maths are ported function-by-function from `legacy/artifacts/api-server/lib/core.js` into `convex/lib/rescueRules.ts` (pure functions, no `ctx`), with its self-test ported to `convex/lib/rescueRules.test.ts` (vitest).

## Frontend

Routes (App Router). All under `app/(app)/` are client components that read Convex with `useQuery`; layout wraps `ClerkProvider` + `ConvexProviderWithClerk` (copy namosdesk's provider file).

| Route | File | Purpose |
|---|---|---|
| `/` | `app/page.tsx` | Signed out: one-screen landing (what it does, Sign in button). Signed in: redirect to `/rescue` |
| `/onboarding` | `app/(app)/onboarding/page.tsx` | Org name input + **Create organisation** (only when `orgs.mine` is null) |
| `/rescue` | `app/(app)/rescue/page.tsx` | The live thread |
| `/events`, `/events/[id]` | `app/(app)/events/...` | List + detail/edit + **Start rescue** |
| `/nonprofits`, `/nonprofits/[id]` | `app/(app)/nonprofits/...` | List + detail/edit |
| `/volunteers`, `/volunteers/[id]` | `app/(app)/volunteers/...` | List + detail/edit |
| `/settings` | `app/(app)/settings/page.tsx` | Org name, coordinator phone, default safe window |
| `/v/[token]` | `app/v/[token]/page.tsx` | Volunteer job page, no sign-in |

### Design tokens (`app/globals.css`, Tailwind 4 `@theme`)
From `legacy/public/styles.css` (what shipped; wins over older values per design-brief):
`--color-page: #FBE8D6; --color-card: #FFFFFF; --color-ink: #2A1838; --color-muted: #7A6A82; --color-accent: #6E4AE8; --color-accent-soft: #ECE7FF; --color-done: #2E8B57; --color-done-soft: #DDF3E6;` plus urgent `--color-urgent: #F2541B`. Fonts: Bricolage Grotesque (headings), Figtree (body) via `next/font/google`. Radius tokens `--radius-card: 12px; --radius-button: 8px`. No borders, shadows, gradients, dividers; no blue. Max 2 font weights (400, 600).

### Shared components (`components/ui/`)
Build once, use everywhere; never hand-roll a card or button className in a page.
- `Card.tsx`: `{ children, className? }` → `div.bg-card rounded-[12px] p-4 lg:p-4`.
- `Button.tsx`: `{ variant: "primary" | "secondary" | "ghost", size?: "md" | "lg", icon?: ReactNode, children, ...button }`. primary `bg-ink text-white`, secondary `bg-accent-soft text-ink`, ghost text only; `h-11 lg:h-9`, `lg` = `h-14` (phone primary). `whitespace-nowrap rounded-[8px] px-4 font-semibold`. Disabled `opacity-50 cursor-not-allowed`.
- `IconButton.tsx`: `{ label: string, icon, onClick }` → `aria-label`, `h-11 w-11 lg:h-8 lg:w-8`.
- `Field.tsx`: label above, input `bg-page rounded-[8px] h-11 px-3 text-base` (16px stops iOS zoom), no border, error text `text-sm text-urgent` below.
- `Stepper.tsx`: `{ value, min, max, onChange, label }` − / value / + , 44px buttons.
- `Segmented.tsx`: replaces native selects (place type, accepts).
- `DatePicker.tsx`: custom, replaces `<input type=date>`.
- `StatusDot.tsx`: `{ tone: "done" | "progress" | "urgent" | "idle", text }` → 7px dot + text (no pills, except countdown chip and quick replies).
- `Sheet.tsx`: phone pull-up sheet, closes on Esc, swipe-down, scrim tap; sized to content.
- `EmptyState.tsx`: `{ sentence, action?: ReactNode }`.
- `Avatar.tsx`: initials, one tone `bg-accent-soft text-ink`.

### Shell (`components/shell/`)
- `AppShell.tsx`: phone/tablet (<1024px): top bar (logo mark 28px, page title, account `IconButton`) + `BottomTabs`. Laptop: `Sidebar` (200px, white, collapsible with `PanelLeft`, state in `localStorage['frhq.sidebar']`) | main | `StatusColumn` (340px, only on /rescue while a rescue is active, collapsible with `PanelRight`).
- `BottomTabs.tsx`: 4 tabs, icon + label inline-below per mobile convention, 56px + safe area: Rescue (Zap), Events (Calendar), Nonprofits (Building2), Volunteers (Users). lucide-react icons, never Sparkles. Orange 6px dot on Rescue while a rescue is active.
- `AccountDrawer.tsx`: user name/email, Settings link, Keyboard shortcuts (laptop), **Demo tools** section (Start sample rescue, Fast-forward 1 minute, Simulate a nonprofit yes, Simulate a volunteer reply, Reset sample data), each labelled "Demo", Sign out.
- Hotkeys (laptop): Cmd/Ctrl+1..4 tabs, Cmd/Ctrl+/ sidebar, Cmd/Ctrl+\ status column, Esc closes sheets, `?` shortcut sheet, `M` mic, `P` photo when focus is not in a field.

### Rescue screen (`components/rescue/`)
- `RescueEmpty.tsx`: no active rescue. Sentence "Pick today's event to start." + list of today's and upcoming events (Card rows: name, venue, date as three separate text runs on one line) each with **Start rescue** (secondary). If no events: EmptyState "Add your first event." + **Add event** (primary → /events?new=1).
- `CountdownBar.tsx`: pinned top of thread: 44px ring with mm:ss, one-line state from `lots` ("100 tacos · calling 3 nonprofits"), chip (Open / Calling / On the way / Done / Time up). "Sample data" chip when `rescue.sample`.
- `Thread.tsx`: feed rows (HQ left with avatar "HQ", You right), newest at bottom, auto-scroll unless the user scrolled up.
- `PhotoStep.tsx`: primary **Take a photo of what's left** (`h-14`, opens `<input type=file accept=image/* capture=environment>`), links "Choose from gallery" and "Count by hand". Estimate starts on file select (no extra button). Loading row "Looking at your photo…" with pulse. Error row: "Couldn't read that photo. Try again or count by hand."
- `ConfirmCard.tsx`: "About 100 tacos and 6 sandwiches." + **Yes, alert nonprofits** (primary) + **Fix** (secondary, opens per-item `Stepper` list + Add item). If no nonprofit has a phone: primary disabled, inline urgent note "No nonprofit has a phone yet." + link **Add a phone** → /nonprofits.
- `OutreachCard.tsx`: per lot: title "100 tacos", line "First yes gets it.", rows per nonprofit `StatusDot` (calling / said no / **said yes** / no phone, skipped / taken), then volunteer stage rows (calling Jordan / on the way / delivered). No manual Accept/Decline buttons (those live in Demo tools).
- `SummaryCard.tsx`: rescued / not rescued totals, per-nonprofit portions, **Start a new rescue**.
- `Composer.tsx`: 56px mic (idle / recording with elapsed time / processing spinner) → `ai.transcribe`, text field, send arrow only while text typed. Max 3 quick-reply chips per step (e.g. "What's left?", "Who's free?"). Spoken commands echo as a You row before acting. Mic hidden if `MediaRecorder` unsupported.
- `StatusSheet.tsx` (phone) / `StatusColumn.tsx` (laptop): ring, one sentence, 3-part bar (rescued / on the way / unclaimed), Nonprofits list, Volunteers list, each with `StatusDot`.

### Events / Nonprofits / Volunteers screens
List page: header row = page title only; toolbar row = search field (left) + primary **Add event/nonprofit/volunteer** (right). Rows are Cards, one line each, values in separate text runs (name · venue · date; name · type · distance · capacity; name · phone ••2671 · can be asked). Empty: EmptyState with one sentence + Add button. Detail page: Fields (Segmented for type and accepts, Stepper for capacity, DatePicker for date), **Save** (primary, disabled until changed), **Remove** (ghost, inline confirm "Remove Partner shelter A? Yes, remove / Cancel"), validation errors under the field in plain language from the Convex error. Volunteers detail adds **Call** (uses `calls.connectVolunteer`; disabled with hint when no coordinator phone in Settings).

### Volunteer page (`app/v/[token]/page.tsx`)
No shell. "Hi Jordan", Card with Pick up / Drop off / Get it there by (label left, value right rows), then one action set by status: offered → **Accept** (primary) + **Decline** (secondary); accepted/picked_up → **Delivered** (primary); delivered → "Thank you. It's recorded." Expired → "This link has expired. Call the organiser." Uses `volunteerLink.view` / `respond`.

## State / Data Flow

`RescuePage: useQuery(api.rescues.active)` → renders Empty / Photo / Confirm / Outreach / Summary by `journeyStep` → user acts → mutation/action → Convex updates rows → `rescues.active` re-runs reactively on every client of the org (replaces SSE). Calls: `alertNonprofits` → scheduler → `calls.placeCalls` (Twilio) → Twilio hits `convex/http.ts` → internal mutations update offers → UI updates. Timeouts: scheduled `checkPlaceTimeout` + 1-minute cron.

Local state: `Composer` (`recording: boolean, elapsed: number, draft: string`), `ConfirmCard` (`editing: boolean, counts: Record<string, number>`), `AppShell` (`sidebarOpen`, `statusOpen`, `sheetOpen`).

## Auth / Permissions
See `../rebuild-security/design.md`. Summary: Clerk middleware on all app routes; `requireMember` in every Convex function; `/v/[token]` and `/twilio/*` public but authenticated by signed token and Twilio signature respectively.

## Edge Cases & Error States

| Scenario | Handling |
|---|---|
| Signed in, no org | Redirect to /onboarding |
| Second rescue started while one is active | Error toast "A rescue is already running." + link to it |
| Photo unreadable | `unreadable: true` → "Couldn't read that photo." + Count by hand |
| OpenAI key missing | Action returns `{ error: "Photo estimates are not set up." }`, Count by hand still works |
| Twilio not configured | Confirm card note "Calls are not set up yet." primary disabled |
| Daily cap reached | Message from security design ("Today's limit for photo estimates is reached. Count by hand.") |
| No nonprofit has a phone | Confirm primary disabled, link to Nonprofits |
| Nobody says yes in 10 min | Lot unclaimed, HQ row "Nobody took the 100 tacos." |
| No free volunteer | Lot waits; row "Waiting for a free volunteer"; re-offered when one is added or freed |
| Twilio call fails | Error row "Couldn't reach Shelter A. Trying the next one." (never hidden) |
| Volunteer link reused after delivery | Thank-you state, no actions |
| Network drop | Convex reconnect; banner "Reconnecting…" from `useConvexConnectionState` |
| Deadline passes mid-outreach | Cron expires; summary shows partial result |

## Technical Decisions

| Decision | Choice | Rationale |
|---|---|---|
| Rebuild vs patch | Rebuild on Namos stack | Naya, 2026-12-07 |
| Same repo | Yes, legacy moved to `legacy/` | Keeps history and the contract docs |
| Realtime | Convex reactive queries | Replaces SSE + in-memory state |
| Twilio | `fetch` from Convex actions | Same as today, no SDK on Workers |
| AI | `openai` SDK in Convex actions | Keys never reach the Worker or browser |

## Dependencies
Requires: `../rebuild-security/` (built in the same pass), a Convex project (team to be chosen by Naya), a Clerk application, Twilio number webhook pointed at the Convex HTTP URL, a custom domain on Cloudflare.

## Risks & Mitigations

| Risk | Mitigation |
|---|---|
| Behaviour drift from the tested legacy core | Port `core.selftest.mjs` cases into vitest for `rescueRules.ts` before UI work |
| Large photos and audio | Upload to Convex file storage, pass storage ids; client resizes photos to 1600px JPEG; server rejects > 2 MB per file and deletes after use |
| Twilio webhook spoofing | Signature check (security design) |
| Cost abuse | Caps + auth (security design) |
