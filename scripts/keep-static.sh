#!/usr/bin/env bash
# A page opened before a deploy still asks for files of the build it came with: the wallet's code, the money steps'.
# Puts the last build's own files beside the new one's, so that page goes on working. They stay for one deploy: what the
# last build was keeping itself isn't carried on (kept.txt says which files those are).
#   scripts/keep-static.sh .next .next-new
set -euo pipefail
export LC_ALL=C
old="$1"
new="$2"
[ -d "$old/static" ] && [ -d "$new/static" ] || exit 0
files() { (cd "$1/static" && find . -type f | sort); }
before="$( { cat "$old/kept.txt" 2>/dev/null || true; } | sort)"
comm -23 <(files "$old") <(printf '%s\n' "$before") | comm -23 - <(files "$new") > "$new/kept.txt"
rsync -a --files-from="$new/kept.txt" "$old/static/" "$new/static/"
echo "kept $(wc -l < "$new/kept.txt" | tr -d ' ') files of the last build"
