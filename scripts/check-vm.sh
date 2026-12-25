#!/usr/bin/env bash
# Check Nacvik on the VM instead of a laptop: the same files a deploy sends, in a folder of its own, then the typecheck,
# the tests and the production build. Low priority with a memory cap, so the live apps beside it never wait.
#   scripts/check-vm.sh              everything
#   scripts/check-vm.sh sync         only the copy
#   scripts/check-vm.sh types|test|build
#   scripts/check-vm.sh run '<cmd>'  one command in that folder
# Copies no secrets: the folder has its own database and a session secret made there. Never touches the live app.
set -euo pipefail
KEY="${PARALLAXPAY_VM_KEY:-$HOME/.ssh/sage-vm.key}"
VM="${PARALLAXPAY_VM:-ubuntu@80.225.209.190}"
R="${CHECK_DIR:-/home/ubuntu/nacvik-check}"
LIVE=/home/ubuntu/parallaxpay-solana
NODE=/home/ubuntu/.nvm/versions/node/v22.23.2/bin
# One connection for the whole run.
SSH="ssh -o StrictHostKeyChecking=no -o ControlMaster=auto -o ControlPersist=60 -o ControlPath=$HOME/.ssh/cm-%C -i $KEY"
S() { $SSH -n "$VM" "$@"; }
# In the check folder, with Node 22, at most 4 GB, and only the CPU the live apps leave.
CAP="systemd-run --user --scope -q -p MemoryMax=4G -p CPUWeight=10 nice -n 15"
IN() { S "cd $R && export PATH=$NODE:\$PATH NODE_OPTIONS=--max-old-space-size=2560 && $CAP bash -c $(printf '%q' "$1")"; }
cd "$(dirname "$0")/.."

sync() {
  S "mkdir -p $R/var"
  rsync -az --delete -e "$SSH" \
    --exclude node_modules --exclude .next --exclude '.next-*' --exclude var --exclude '.env*' --exclude .git --exclude .claude --exclude 'next-env.d.ts' \
    --exclude .installed --exclude .tsc --exclude test.tap --exclude '*.log' \
    ./ "$VM:$R/"
  S "cd $R && test -f .env.local || { umask 077; printf 'SESSION_SECRET=%s\nLIVE_KEY_SECRET=%s\n' \"\$(openssl rand -hex 32)\" \"\$(openssl rand -hex 32)\" > .env.local; }"
  # The live app's packages when the lock file is the same one, else a clean install.
  S "cd $R && cmp -s package-lock.json .installed && exit 0; rm -rf node_modules; if cmp -s package-lock.json $LIVE/package-lock.json; then nice -n 15 cp -a $LIVE/node_modules node_modules; else export PATH=$NODE:\$PATH; nice -n 15 npm ci --no-audit --no-fund 2>&1 | tail -1; fi; cp package-lock.json .installed"
}
# One at a time, and only when a file has changed since it last passed: two at once take more than twice as long there.
types() {
  local t="/tmp/$(basename "$R").tsc"
  IN "exec 7>$t.lock; flock -w 900 7; h=\$(find app components engine lib research scripts tests *.ts *.json -type f \\( -name '*.ts' -o -name '*.tsx' -o -name '*.mts' -o -name '*.json' \\) -print0 | sort -z | xargs -0 md5sum | md5sum); if [ \"\$h\" = \"\$(cat $t.ok 2>/dev/null)\" ]; then echo 'types ok'; else npx tsc --noEmit --incremental --tsBuildInfoFile .tsc && echo \"\$h\" > $t.ok && echo 'types ok'; fi"
}
tests() { IN "npx tsx --test --test-concurrency=4 --test-reporter=tap tests/*.test.ts > test.tap 2>&1; code=\$?; grep -E '^not ok|^# (tests|pass|fail)' test.tap; exit \$code"; }
# Busy as it is, it gets five seconds for a connection: after a quarter of one, Node would drop the font's.
build() { IN "rm -rf .next-check && NODE_OPTIONS=\"\$NODE_OPTIONS --network-family-autoselection-attempt-timeout=5000\" NEXT_DIST_DIR=.next-check npx next build > build.log 2>&1; code=\$?; tail -3 build.log; rm -rf .next-check; exit \$code"; }

case "${1:-all}" in
  sync) sync ;;
  types) types ;;
  test) tests ;;
  build) build ;;
  run) IN "$2" ;;
  all) sync && types && tests && build ;;
  *) sed -n '2,10p' "$0"; exit 2 ;;
esac
