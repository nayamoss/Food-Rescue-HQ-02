# Food Rescue HQ

Read `README.md` for what the app does and how to run it, and `AGENTS.md` for the rules every agent follows here. `docs/CONTRACT.md` is the source of truth for the API and data.

## Replit notes

- Run: `npm start` (runs `node server.js`) with `PORT` set. The app serves the UI at `/` and the API at `/api`; `/food-rescue-hq/api/*` is the same API with the prefix stripped.
- The original Replit scaffolding (React app, mockup sandbox, database libs) was removed on 2026-12-07; the live app never used it and it carried every security alert.
- Local JSON state (`data/state.json`) survives workspace restarts. It is not durable across autoscale instances.
