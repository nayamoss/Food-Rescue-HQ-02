# Food Rescue HQ

Read `README.md` for what the app does and how to run it, and `AGENTS.md` for the rules every agent follows here. `docs/CONTRACT.md` is the source of truth for the API and data.

## Replit notes

- Run: `npm start` (runs `node server.js`) with `PORT` set. The app serves the UI at `/` and the API at `/api`; `/food-rescue-hq/api/*` is the same API with the prefix stripped.
- The workspace scaffolding (`artifacts/food-rescue-hq`, `artifacts/mockup-sandbox`, `lib/`) is kept but not used by the live app. Do not replace it destructively.
- Local JSON state (`data/state.json`) survives workspace restarts. It is not durable across autoscale instances.
