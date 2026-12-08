#!/bin/bash
# Restart the live app (port 3071, served at foodhq.namosdemos.site) when the code changed and all self-tests pass.
# The app and its Cloudflare tunnel run as launchd agents, so they start at login and restart if they crash:
#   ~/Library/LaunchAgents/site.namosdemos.foodhq.app.plist     (node server.js in the main checkout, PORT=3071)
#   ~/Library/LaunchAgents/site.namosdemos.foodhq.tunnel.plist  (cloudflared with ~/.cloudflared/foodhq.yml)
# Logs: ~/Library/Logs/foodhq-app.log and ~/Library/Logs/foodhq-tunnel.log
cd "$(dirname "$0")/.." || exit 1
STAMP=/tmp/foodhq-deployed.sig
SIG=$( (git rev-parse HEAD; git diff; find public artifacts/api-server/lib artifacts/api-server/server.js -type f -newer .git/HEAD 2>/dev/null) | shasum | cut -c1-12)
[ -f "$STAMP" ] && [ "$(cat $STAMP)" = "$SIG" ] && { echo "$(date +%H:%M) no changes"; exit 0; }
for t in core voice sms agent estimate transcribe connect; do
  (cd artifacts/api-server && node lib/$t.selftest.mjs >/dev/null 2>&1) || { echo "$(date +%H:%M) $t self-test failed, not deploying"; exit 1; }
done
for f in public/*.js artifacts/api-server/server.js; do node --check "$f" || { echo "$(date +%H:%M) syntax error in $f"; exit 1; }; done
launchctl kickstart -k "gui/$(id -u)/site.namosdemos.foodhq.app" || { echo "$(date +%H:%M) launchd agent not loaded, see README Hosting"; exit 1; }
sleep 3
CODE=$(curl -s -o /dev/null -w "%{http_code}" https://foodhq.namosdemos.site/api/state)
echo "$SIG" > "$STAMP"
echo "$(date +%H:%M) deployed $(git rev-parse --short HEAD), live check $CODE"
