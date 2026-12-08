# Food Rescue HQ

Food Rescue HQ helps an event organiser get leftover food to people who can use it before it goes bad.

The organiser says or photographs what is left. The app calls nearby nonprofits, gives the food to the first one that says yes, then calls a volunteer to carry it there. The rescue counts as done only when the volunteer confirms the drop-off.

Status: offline since 2026-12-07. It had no login, so anyone could spend the OpenAI and Twilio budget. It is being rebuilt with accounts and spending limits: see [docs/features/real-app-rebuild](docs/features/real-app-rebuild/requirements.md) and [docs/features/rebuild-security](docs/features/rebuild-security/requirements.md).

## How a rescue works

1. **Event.** The organiser picks or adds the event (name, venue, date, what was ordered, how long the food stays safe).
2. **What is left.** They take a photo, or say one sentence such as "About 100 tacos and 10 sandwiches left at the main hall, good for 45 minutes." The app estimates the amounts and shows a confirm card before anyone is called.
3. **Matching.** Each leftover item becomes a **lot**. Every nonprofit that takes that kind of food is proposed for it, nearest first.
4. **Nonprofits (stage 1).** Every proposed nonprofit with a phone is called at once: press 1 to take it, 2 to pass. The first yes wins. If nobody says yes within 10 minutes, the lot is marked unclaimed.
5. **Volunteers (stage 2).** As soon as a nonprofit says yes, the first free volunteer with a phone is called with the pickup and drop-off. If they decline, the next one is called.
6. **Delivered.** The volunteer confirms the drop-off on their link (`/v/:id`) or by calling the number back. The organiser gets a summary: how much was rescued and where it went.

Calls are voice only. Text messages exist but stay off unless `SMS_ENABLED=true`.

## Run it locally

Requirements: Node 24 and pnpm. The only packages are `express` and `pino`.

```bash
pnpm install
cp .env.example .env   # fill in what you have; everything is optional
PORT=3000 node --env-file=.env server.js
```

Open http://localhost:3000. With no keys set the app still runs: calls, photo estimates and transcription are skipped with a plain message, and the quick report falls back to a simple parser.

## Settings (`.env`)

| Variable | What it does |
|---|---|
| `PORT` | Port to listen on. Required. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` | Outgoing and incoming calls. Without them, no calls are placed. |
| `PUBLIC_BASE_URL` | The public address Twilio calls back to, e.g. `https://foodhq.namosdemos.site`. |
| `OPENAI_API_KEY` | Photo estimates, the agent's questions, the quick report and speech to text. |
| `OPENAI_VISION_MODEL`, `OPENAI_AGENT_MODEL`, `OPENAI_TRANSCRIBE_MODEL` | Optional model overrides. |
| `SMS_ENABLED` | `true` to also send texts. Default off. |
| `DATA_DIR` | Folder for `state.json`. Default `data/`. |

Twilio: point the number's incoming-call webhook at `POST {PUBLIC_BASE_URL}/voice/inbound` so volunteers can call back to confirm a delivery.

## Tests

Self-tests run offline (Twilio and OpenAI are stubbed):

```bash
pnpm test
```

## Hosting

The live site runs on Naya's Mac: the app on port 3071 from the main checkout (`codetv-hackathon-main/food-rescue-app`, branch `main`), exposed at foodhq.namosdemos.site through a Cloudflare tunnel (`~/.cloudflared/foodhq.yml`). Both run as launchd agents, so they start when she logs in and restart within seconds if they crash:

- `~/Library/LaunchAgents/site.namosdemos.foodhq.app.plist`
- `~/Library/LaunchAgents/site.namosdemos.foodhq.tunnel.plist`
- Logs: `~/Library/Logs/foodhq-app.log`, `~/Library/Logs/foodhq-tunnel.log`

To ship: update the main checkout (`git pull`), then run `scripts/redeploy-local.sh`. It runs the self-tests, restarts the app through launchd, and checks the live URL. Nothing deploys automatically. The site is down whenever the Mac is off.

State is a single JSON file (`data/state.json`), written atomically after every change. There is no database and no login yet (login is planned last).

## Where things are

| Path | What is there |
|---|---|
| `server.js` | Entry point. Loads `artifacts/api-server/server.js`. |
| `artifacts/api-server/server.js` | Express app: routes, live updates stream (`/api/stream`), static files. |
| `artifacts/api-server/lib/core.js` | Events, reports, lots, offers, volunteers, places, matching, state file. |
| `artifacts/api-server/lib/voice.js` | Twilio calls to nonprofits and volunteers, keypress answers, call-backs. |
| `artifacts/api-server/lib/connect.js` | "Call this volunteer" from the app: rings the organiser, then connects. |
| `artifacts/api-server/lib/quick.js` | One sentence to event, report, lots and stage 1 calls. |
| `artifacts/api-server/lib/estimate.js` | Photo to food counts. |
| `artifacts/api-server/lib/agent.js` | The agent's event questions and match explanations. |
| `artifacts/api-server/lib/transcribe.js` | Mic recordings to text. |
| `artifacts/api-server/lib/sms.js` | Texts (off by default). |
| `public/` | The app people use: `index.html`, `rescue-chat.js`, `styles.css`, volunteer page `v.html`. |

## More docs

- [AGENTS.md](AGENTS.md): rules for coding agents working in this repo.
- [docs/CONTRACT.md](docs/CONTRACT.md): full API, data shapes and the two-stage outreach rules. The source of truth for behaviour.
- [docs/design-brief.md](docs/design-brief.md): design direction (Pocket HQ) and the UI checklist.
- [docs/flow.html](docs/flow.html): the rescue flow as a diagram.
- [DECISIONS.md](DECISIONS.md): what was decided, when, and by whom.
- Planning docs (PRD, user journey, demo script) live in the separate repo `nayamoss/food-rescue-docs`.

## License

Copyright (c) 2026 Naya Moss. All rights reserved. The code is public to view only; using, copying, hosting or building on it needs written permission. See [LICENSE](LICENSE).
