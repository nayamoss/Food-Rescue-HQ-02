# Decisions

One line per decision, newest at the bottom. Never edit or delete a line; add a new one that names the old one when something changes.

Format: `- YYYY-MM-DD | decision | Source: who/what | Why: one line`

Entries dated 2026-10-14 were reconstructed on 2026-12-07 from `replit.md`, `.agents/memory/`, `docs/CONTRACT.md`, `docs/design-brief.md` and the git log. The source names the file each came from.

- 2026-10-14 | Web app, phone first; not a native mobile app | Source: replit.md ("The user confirmed this is a web dashboard") and .agents/memory/mobile-usability.md (Naya, quoted: "i need this to be mobile optimisted") | Why: organisers use it on their phone at the event
- 2026-10-14 | Login is built last | Source: .agents/memory/authentication-sequencing.md (Naya, quoted: "login will be last") | Why: core rescue flow first
- 2026-10-14 | No database; state in an atomically written JSON file | Source: replit.md and docs/CONTRACT.md | Why: hackathon scope, one instance
- 2026-10-14 | Pocket HQ visual direction; styles.css colours win over older values in replit.md | Source: docs/design-brief.md ("Naya chose it for this app") | Why: one source for colours
- 2026-10-14 | Two-stage voice outreach: nonprofits first (first yes wins, 10 minute window), then volunteers | Source: docs/CONTRACT.md, commit f00ae5f | Why: the food needs a destination before someone carries it
- 2026-10-14 | Only a volunteer's delivery confirmation counts as rescued | Source: docs/CONTRACT.md | Why: honest totals
- 2026-10-14 | Voice calls by default; texts only with SMS_ENABLED=true | Source: commit 3b81884 | Why: calls get answered faster at events
- 2026-10-14 | Phones masked in everything the browser receives | Source: docs/CONTRACT.md, commit b4079a5 | Why: volunteer and partner privacy
- 2026-10-14 | Confirm card before any nonprofit is called; start from the event | Source: commit 8197760 | Why: no calls on a wrong estimate
- 2026-12-07 | README.md for people, AGENTS.md (CLAUDE.md points to it) for agents; replit.md trimmed to Replit notes | Source: Naya in thread, quoted: "i want to make it both human and agent readbale" | Why: app went live and the old replit.md described an earlier version
- 2026-12-07 | Proprietary, all rights reserved; replaces the MIT license field from the Replit scaffold | Source: Naya in thread, quoted: "can we add a liscence so people dont steal the code and idea and use it" | Why: repo is public for the hackathon but the code is not free to reuse
- 2026-12-07 | dev is the default branch; main fast-forwarded to dev so the MIT license and old Replit code are gone from every branch | Source: Naya in thread, quoted: "just do whats best" | Why: public hackathon repo should show one current version
- 2026-12-07 | Removed unused Replit scaffolding (React app, mockup sandbox, lib/*, TypeScript build); dependencies are express and pino only | Source: Naya in thread, quoted: "can we work on the security warning please" | Why: all 27 Dependabot alerts came from packages the live app never loaded; pnpm audit now clean
- 2026-12-07 | Live app and its Cloudflare tunnel run as launchd agents (start at login, restart on crash) from the main checkout | Source: Naya in thread, quoted: "ok please continue" (agreeing to make the site survive restarts) | Why: the site was down earlier today because both were plain background processes
- 2026-12-07 | Legacy site taken offline (launchd app and tunnel disabled) | Source: Naya in thread, quoted: "someone can use up my ai usage" | Why: no login, no spend caps, forgeable Twilio webhooks
- 2026-12-07 | Rebuild on the Namos stack (Next.js on Cloudflare Workers, Clerk, Convex, OpenAI) with orgs, caps and signed volunteer links | Source: Naya picked "Rebuild on your stack" in thread | Why: "its not even close to a real app horrible ui"
- 2026-12-08 | 100% mobile first: every screen is designed at 375px first; larger screens only widen the content column and swap bottom tabs for a sidebar. The laptop status column and hotkeys from the plan are dropped | Source: Naya in thread, quoted: "this needs to be 100% mobile first" | Why: organisers use it standing at the event with a phone
- 2026-12-08 | Convex project goes in the naya-moss team, not nayamoss | Source: Naya picked "Use naya-moss team" after the nayamoss team hit its 40-deployment limit | Why: no deletions needed
- 2026-12-08 | Naya creates the Clerk app herself | Source: Naya in thread ("No, I'll create the Clerk app") | Why: the Clerk CLI on the Mac is logged into an account that is not hers
- 2026-12-08 | No LLM chat agent in the rebuild; "What's left?" and "Who's free?" are answered from live data | Source: agent's own call (unapproved) | Why: fewer paid calls and nothing to abuse; the legacy agent only restated state
- 2026-12-08 | Clerk app "Food Rescue HQ" (development instance, issuer https://patient-yak-1410.clerk.accounts.dev) created by the agent in Naya's Clerk dashboard, with a JWT template named convex | Source: Naya in thread, quoted: "FIGURE IT OUT" | Why: the Clerk CLI on the Mac is logged into an account that is not hers; the dashboard in the browser is hers
- 2026-12-08 | @clerk/nextjs v7 (Core 3) | Source: Clerk refused sign-in on a new app with v6 ("This app uses an outdated version of Clerk") | Why: new Clerk apps require Core 3; Imori already uses v7
- 2026-12-08 | Test user frhq-test+clerk_test@example.com on the dev Clerk instance, signed in with one-time sign-in tokens from the Backend API | Source: agent's own call | Why: browser verification without typing a password into Clerk
- 2026-12-08 | Local development runs on port 3087 and an anonymous local Convex backend until the naya-moss Convex project exists | Source: agent's own call | Why: port 3000 belongs to another agent's Takumi server; the Convex CLI is not logged in as naya-moss
- 2026-12-08 | Backend moves from Convex to Cloudflare D1 + one Next.js API route on the Worker | Source: Naya in thread, quoted: "or use d1" and "just do whats best" | Why: the nayamoss Convex team is full (40 deployments) and the naya-moss team is not reachable from this Mac; D1 sits with the Worker host
- 2026-12-08 | D1 database food-rescue-hq created (id 375ea991-82df-4f1c-bd83-985c6b81982b, ENAM); no remote migration applied yet | Source: agent, after Naya said use D1 | Why: wrangler.jsonc needs the id; remote schema waits for the first deploy
- 2026-12-08 | Live updates by polling (rescue screen every 2.5 s, volunteer page every 5 s); past-due timeouts settle on every read | Source: agent's own call | Why: D1 has no subscriptions; reads are cheap; no cron needed for v1
- 2026-12-08 | Deployed to foodhq.namosdemos.site as Worker food-rescue-hq; old tunnel DNS record deleted; remote D1 migrated | Source: Naya in thread, quoted: "it should be fine now, please continue" after the deploy was offered | Why: Launch #6
- 2026-12-08 | Clerk production instance as a secondary app on clerk.foodhq.namosdemos.site, invite-only, Google sign-in off | Source: agent, under Naya's "do as much as you can" | Why: namosdemos.site hosts other apps; production Google sign-in needs Google credentials that do not exist yet; open sign-ups would let strangers spend the AI and call budget
- 2026-12-08 | Twilio number (ending 7374) voice webhook moved from Twilio's demo URL to /api/twilio/voice/inbound; Twilio secrets set | Source: agent, under Naya's "do as much as you can" | Why: Launch #9; no real calls placed yet
- 2026-12-08 | OpenAI not enabled: the old app's key returns 401 | Source: verified with the OpenAI API | Why: needs a new key from Naya (#8)
