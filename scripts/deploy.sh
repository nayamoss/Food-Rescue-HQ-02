#!/bin/bash
# Build and deploy the Worker. Run only when Naya asks for a deploy.
# .env.local holds the development Clerk key for local work; Next.js would bake it into the build,
# so it is set aside during the build. The production publishable key comes from wrangler.jsonc vars
# and .env.production.local (gitignored).
set -e
cd "$(dirname "$0")/.."
restore() { [ -f .env.local.off ] && mv .env.local.off .env.local; [ -f .dev.vars.off ] && mv .dev.vars.off .dev.vars; true; }
trap restore EXIT
[ -f .env.local ] && mv .env.local .env.local.off
[ -f .dev.vars ] && mv .dev.vars .dev.vars.off
npx opennextjs-cloudflare build
if grep -rq "pk_test_" .open-next; then echo "A development Clerk key ended up in the build. Not deploying."; exit 1; fi
npx wrangler deploy
