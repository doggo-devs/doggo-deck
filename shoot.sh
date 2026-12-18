#!/usr/bin/env bash
# Build the deck, shoot one page at several seconds and tile the frames: ./shoot.sh <file prefix, e.g. 04> <secs, e.g. 0.5,2,6> [cols] [scale] [crop x,y,w,h]
# DECK_EDITION selects an edition from deck/src/editions.json, unset the first edition; DECK_LANG=en shoots its translation
# output: /tmp/ds-<worktree name>/<prefix>.png, frames under /tmp/ds-<worktree name>/<prefix>/; one directory per worktree, so parallel work does not collide
set -euo pipefail
cd "$(dirname "$0")"
D=/tmp/ds-$(basename "$PWD")
n=$(bun build.ts --ordinal "$1" 2>/dev/null) || { echo "no page $1 in ${DECK_EDITION:-the first edition}: set DECK_EDITION" >&2; exit 1; }
out=$D/$1; rm -rf "$out"; mkdir -p "$out"
bun skill/scripts/deck.ts shot deck --slides "$n" --at "$2" --out "$out" >/dev/null
files=$(ls "$out"/*.png | sort -t@ -k2 -n)
bun tile.ts "$D/$1.png" "${5:-0,0,1920,1080}@${4:-0.5}" "${3:-2}" $files
