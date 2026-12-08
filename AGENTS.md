# AGENTS.md

Instructions for coding agents (Claude Code, Codex, Cursor, Replit Agent and others) working in this repo. Read this, then `docs/CONTRACT.md`, before changing code. Humans start at `README.md`.

## What this app is

Food Rescue HQ: an organiser reports leftover event food (photo, voice or text), the app calls nearby nonprofits (first yes wins), then calls a volunteer to carry it. A lot counts as rescued only when the volunteer confirms delivery. Offline since 2026-12-07 and being rebuilt on Next.js + Clerk + Convex on Cloudflare: the plan is `docs/features/real-app-rebuild/` and `docs/features/rebuild-security/`. Do not re-enable the legacy launchd agents.

## Sources of truth, in order

1. `docs/CONTRACT.md`: endpoints, state shapes, offer and lot statuses, outreach rules. If code and contract disagree, fix one of them in the same change.
2. `docs/design-brief.md`: UI direction and checklist. `public/styles.css` holds the real colour values.
3. `DECISIONS.md`: why things are the way they are. Append a line for every new decision: `- YYYY-MM-DD | decision | Source: ... | Why: ...`. Never edit old entries.
4. User journey: `17-user-journey.md` in the `nayamoss/food-rescue-docs` repo.

## Stack

- Node 24, pnpm. Plain Express (`artifacts/api-server/server.js`) plus vanilla HTML, CSS and JS in `public/`. No build step, no TypeScript, no React.
- The only dependencies are `express` and `pino`. Every new package adds supply-chain and security-alert risk: prefer Node built-ins (`fetch`, `node:crypto`) and justify any addition in DECISIONS.md. Run `pnpm audit` after changing dependencies.

## Rules that must not break

- **No database.** State lives in memory and is saved atomically to `DATA_DIR/state.json` (default `data/`) after every mutation. Keep the atomic write. New state keys must be optional and normalised on load, because old saved state must still load.
- **Phone numbers never reach the browser.** `core.snapshot()` masks every phone to `phoneSet` and `phoneLast4`. Only server-side voice and SMS code may use `core.internalState()`. Never return it from an HTTP route. Never put a phone number in feed text, error messages or logs.
- **Missing keys never crash the app.** Without Twilio or OpenAI env vars, skip the call or estimate and say so in plain language.
- **Voice only by default.** Texts go out only when `SMS_ENABLED=true`.
- **Only delivered counts as rescued.** `summary.rescued` and `totals.rescued` count `dropped_off` portions only.
- **No placeholder phone numbers.** `+1 202 555 xxxx` style numbers are rejected on input and dropped on load. Seed volunteers have no phone.
- **No secrets in code.** Read env vars only; add new ones to `.env.example` with an empty value.
- **No login** until Naya asks for it (see `.agents/memory/authentication-sequencing.md`).
- **Phone first.** Every UI change must work at 375px, 768px and 1280px (see `.agents/memory/mobile-usability.md`).
- Errors: 400 for bad input, 404 for unknown ids, 409 for rule conflicts, always with a plain-language `{ error }`.
- Every mutation broadcasts the new masked snapshot on `/api/stream`.

## Where to change what

| Change | File |
|---|---|
| Data, matching, lots, offers, state file | `artifacts/api-server/lib/core.js` (plus small wiring in `server.js`) |
| Calls, call scripts, keypress handling | `artifacts/api-server/lib/voice.js` |
| Call a volunteer from the app | `artifacts/api-server/lib/connect.js` |
| One-sentence report | `artifacts/api-server/lib/quick.js` |
| Photo estimate | `artifacts/api-server/lib/estimate.js` |
| Agent questions and explanations | `artifacts/api-server/lib/agent.js` |
| Speech to text | `artifacts/api-server/lib/transcribe.js` |
| Texts | `artifacts/api-server/lib/sms.js` |
| UI | `public/` only |

Voice and SMS talk to the core only through the `voiceCore` adapter in `artifacts/api-server/server.js`.

## Check your work

```bash
pnpm test
pnpm audit
node --check artifacts/api-server/server.js && for f in public/*.js; do node --check "$f"; done
```

Then run the app (`PORT=3000 node --env-file=.env server.js` from the repo root), open it in a real browser, and walk the rescue from event to delivered summary. Tests passing is not enough.

## Branches and deploys

- `dev` is the default branch and where finished work is merged. `main` matches `dev` as of 2026-12-07; only Naya decides when to update it again.
- Never push to `main` unless Naya says so. Never deploy without Naya asking in the conversation. Deploys are manual: pull the main checkout, then `scripts/redeploy-local.sh` restarts the launchd agent `site.namosdemos.foodhq.app` (port 3071, behind the Cloudflare tunnel for foodhq.namosdemos.site). Never start the app with `nohup` on 3071: launchd owns that port.
- Never commit `.env` or `data/`.
