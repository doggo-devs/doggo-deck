#!/usr/bin/env bash
# One frame of the last ./shoot.sh run, or a crop of it: ./view.sh <prefix> <sec> [x,y,w,h] [scale] -> /tmp/ds-<worktree name>/v.png
cd "$(dirname "$0")"
D=/tmp/ds-$(basename "$PWD")
f=$(ls $D/$1/*@$2s.png | head -1)
bun tile.ts $D/v.png "${3:-0,0,1920,1080}@${4:-0.66}" 1 "$f" >/dev/null && echo $D/v.png
