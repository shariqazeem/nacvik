#!/usr/bin/env bash
# Ship Nacvik to the VM without a downtime window: sync the code (never secrets), install, build into
# .next-new while the live site keeps serving .next, swap, restart, verify.
#   scripts/deploy-vm.sh            the web app and the engine
#   scripts/deploy-vm.sh --web      only the web app (the engine keeps running)
# Contains no secrets; the key path is the operator's. Never touches the other apps on the VM.
set -euo pipefail
KEY="${PARALLAXPAY_VM_KEY:-$HOME/.ssh/sage-vm.key}"
VM="${PARALLAXPAY_VM:-ubuntu@80.225.209.190}"
R=/home/ubuntu/parallaxpay-solana
NODE=/home/ubuntu/.nvm/versions/node/v22.23.2/bin
SITE="${PARALLAXPAY_PUBLIC_URL:-https://nacvik.xyz}"
S() { ssh -n -o StrictHostKeyChecking=no -i "$KEY" "$VM" "$@"; }
cd "$(dirname "$0")/.."

echo "== sync"
S "mkdir -p $R/var"
rsync -az --delete -e "ssh -o StrictHostKeyChecking=no -i $KEY" \
  --exclude node_modules --exclude .next --exclude '.next-*' --exclude var --exclude '.env*' --exclude .git --exclude .claude --exclude scripts/seed-public-agent.ts \
  ./ "$VM:$R/"

echo "== secrets (made on the VM once, never copied)"
S "cd $R && test -f .env.local || { umask 077; printf 'SESSION_SECRET=%s\nNEXT_PUBLIC_SITE_URL=%s\n' \"\$(openssl rand -hex 32)\" '$SITE' > .env.local; echo made .env.local; }"
S "cd $R && grep -q '^LIVE_KEY_SECRET=' .env.local || { umask 077; printf 'LIVE_KEY_SECRET=%s\n' \"\$(openssl rand -hex 32)\" >> .env.local; echo added LIVE_KEY_SECRET; }"

echo "== install (beside what's there, then swapped: the live site keeps its packages)"
S "cd $R && export PATH=$NODE:\$PATH && bash scripts/install-deps.sh" || { echo "INSTALL FAILED, live site untouched"; exit 5; }

echo "== push keys (made on the VM once, never copied)"
S "cd $R && export PATH=$NODE:\$PATH && node scripts/vapid-keys.cjs"

echo "== build into .next-new (the live site keeps .next)"
# While it's busy, Node would drop a connection after a quarter of a second, and with it the font: here it gets five.
S "cd $R && export PATH=$NODE:\$PATH NODE_OPTIONS=--network-family-autoselection-attempt-timeout=5000 && rm -rf .next-new .next/types && NEXT_DIST_DIR=.next-new npx next build 2>&1 | tail -2 && test -f .next-new/BUILD_ID" \
  || { echo "BUILD FAILED, live site untouched"; exit 6; }

echo "== keep the last build's files for the pages still open"
S "cd $R && bash scripts/keep-static.sh .next .next-new"

echo "== swap and restart"
APPS=pp-solana-web,pp-solana-engine
[ "${1:-}" = "--web" ] && APPS=pp-solana-web
S "cd $R && rm -rf .next-prev && { [ -d .next ] && mv .next .next-prev || true; } && mv .next-new .next && export PATH=$NODE:\$PATH && pm2 startOrReload ecosystem.config.cjs --only $APPS --update-env >/dev/null && pm2 save >/dev/null && rm -rf .next-prev"
sleep 6

echo "== verify"
for p in / /markets /agent /account /api/health /api/markets /api/real; do printf "%-14s → " "$p"; S "curl -s -o /dev/null -w '%{http_code}' --max-time 30 http://127.0.0.1:3600$p"; echo; done
S "pm2 jlist | node -e 'let d=\"\";process.stdin.on(\"data\",c=>d+=c).on(\"end\",()=>{for(const p of JSON.parse(d).filter(p=>p.name.startsWith(\"pp-solana\")))console.log(p.name,p.pm2_env.status,\"restarts\",p.pm2_env.restart_time)})'"
