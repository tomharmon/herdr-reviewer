#!/bin/sh
# Installs this checkout's mods (reviewer, and tabs-reviewer: Herdr's tab bar
# with a Changes button that opens the reviewer) into Herdr, replacing what is
# there, and checks that they load. Run it again after every checkout or
# edit: Herdr reloads a mod in place when its files change. A symlink will not
# do, Herdr never reloads a linked mod folder.
#
# With the Herdr window open it then swaps the shown layout's tab bar (the
# `tabs` block) for `tabs-reviewer`. Herdr's own layouts are read-only, so a
# shipped one (say `main`) is first cloned as `<name>-reviewer`, which Herdr
# switches to; a layout you cloned yourself is edited in place.
#
# Usage: scripts/install.sh [--no-layout]   (HERDR_APP_HOME picks another Herdr home)
set -eu
layout_step=1
for arg in "$@"; do
  case $arg in
    --no-layout) layout_step=0 ;;
    *) echo "usage: scripts/install.sh [--no-layout]" >&2; exit 2 ;;
  esac
done
mods=$(cd "$(dirname "$0")/../mods" && pwd)
home=${HERDR_APP_HOME:-$HOME/.config/herdr-app}
command -v herdr-app >/dev/null || { echo "herdr-app is not on PATH" >&2; exit 1; }
for name in reviewer tabs-reviewer; do
  src=$mods/$name dest=$home/mods/$name
  [ -f "$src/mod.json" ] || { echo "no mod at $src" >&2; exit 1; }
  if [ -L "$dest" ]; then echo "$dest is a symlink; remove it first (Herdr never reloads a linked mod)" >&2; exit 1; fi
  mkdir -p "$dest"
  # Drop everything but the two files Herdr writes there itself, then copy.
  find "$dest" -mindepth 1 -maxdepth 1 ! -name jsconfig.json ! -name gpui-kit.d.ts -exec rm -rf {} +
  cp -R "$src/." "$dest/"
  herdr-app check "$dest" || { echo "the installed $name fails to load; Herdr keeps the previous build running until it is fixed" >&2; exit 1; }
done
version=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$home/mods/reviewer/mod.json" | head -n 1)
echo "reviewer ${version:-?} installed in $home/mods"

[ "$layout_step" = 1 ] || exit 0
manual="In your layout, replace the \`tabs\` block's mod with \`tabs-reviewer\` (see README, Install)."
shown=$(herdr-app status 2>/dev/null | sed -n 's/^ *"layout": *"\([^"]*\)".*/\1/p' | head -n 1) || shown=
if [ -z "$shown" ]; then
  echo "Herdr isn't open, so the layout was left alone. Run this again with Herdr open, or: $manual"
  exit 0
fi
file=$home/layouts/$shown.json
uses() { grep -q "\"mod\": *\"$2\"" "$1"; }
if [ ! -f "$file" ]; then
  echo "can't find the shown layout at $file. $manual"
  exit 0
fi
if uses "$file" tabs-reviewer; then
  echo "layout $shown already has the reviewer's tab bar"
  exit 0
fi
if ! uses "$file" tabs; then
  echo "layout $shown has no \`tabs\` block to swap. $manual"
  exit 0
fi
if ! grep -q '"cloned_from"' "$file"; then
  # Herdr's own layout: clone it (the clone keeps its look and clicks) and edit the clone.
  clone=$shown-reviewer
  if [ -f "$home/layouts/$clone.json" ]; then
    echo "layout $clone already exists; switch to it with: herdr-app do layout.switch '{\"name\":\"$clone\"}'"
    exit 0
  fi
  herdr-app do layout.clone "{\"name\":\"$shown\",\"as\":\"$clone\"}" >/dev/null
  file=$home/layouts/$clone.json
  i=0
  while [ ! -f "$file" ] && [ $i -lt 50 ]; do sleep 0.1; i=$((i + 1)); done
  [ -f "$file" ] || { echo "Herdr didn't write $file. $manual" >&2; exit 1; }
  shown=$clone
fi
tmp=$file.reviewer-tmp
sed 's/"mod": *"tabs"/"mod": "tabs-reviewer"/' "$file" > "$tmp" && mv "$tmp" "$file"
echo "layout $shown: the tab bar's Changes button now opens the reviewer beside the focused pane"
