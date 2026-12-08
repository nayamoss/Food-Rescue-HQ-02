# Food Rescue HQ roadmap

Updated 2026-12-08. The GitHub issues are the source of truth; this page is the order to do them in.

## Done

- **Rebuild** (#5): Next.js on Cloudflare Workers, D1, Clerk, mobile-first screens, two-stage voice outreach rules carried over from the hackathon app. Merged to `dev`, browser-verified locally.
- **Security layer** (#4): org isolation, phone masking, daily AI and call caps, per-user rate limit, signed Twilio webhooks, hashed expiring volunteer links, US-only dialing.
- Docs, license (all rights reserved), dependency alerts cleared, old site taken offline.

## Launch (milestone "Launch")

In this order. Each step needs Naya's go-ahead where it deploys or touches a dashboard.

1. **#6 Deploy** the Worker to foodhq.namosdemos.site (remote D1 migration, secrets, replace the tunnel).
2. **#7 Clerk production** instance with restricted sign-ups.
3. **#8 Photo estimates and voice** on, tested with real photos and speech on a phone; OpenAI budget set.
4. **#9 Real calls** on, tested end to end with Naya's phone; Twilio US-only.
5. **#10 Remove the legacy app**, launchd agents and tunnel route.

## After launch (milestone "After launch")

- **#11** Cron that settles past-due rescues every minute.
- **#12** Invite other organisers to an organisation.
- **#13** Rescue history and monthly totals.

## Not planned

- Native mobile apps (the web app is mobile first).
- An AI chat assistant (dropped 2026-12-08; see DECISIONS.md).
- Billing or paid plans.
