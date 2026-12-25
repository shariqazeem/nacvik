#!/usr/bin/env bash
# Installs what package-lock.json asks for beside what's there, then swaps the two: the site that's running never misses a
# module, and an install that fails leaves everything as it was. Nothing to do when that lock is the one installed.
#   scripts/install-deps.sh        from the app's folder on the server
set -euo pipefail
want=$(sha256sum package-lock.json | cut -d' ' -f1)
[ "$want" = "$(cat node_modules/.lock-installed 2>/dev/null || true)" ] && { echo "packages: as they were"; exit 0; }
rm -rf .deps-new && mkdir .deps-new
cp package.json package-lock.json .deps-new/
(cd .deps-new && npm ci --no-audit --no-fund 2>&1 | tail -1)
echo "$want" > .deps-new/node_modules/.lock-installed
rm -rf .deps-old
if [ -d node_modules ]; then mv node_modules .deps-old; fi
mv .deps-new/node_modules node_modules
rm -rf .deps-old .deps-new
