#!/bin/sh
# Renders the plugin page's images from listing.html at 1600 × 1000: the cover,
# docs/screenshots/cover.png, and four screenshots, docs/screenshots/listing-<page>.png; and the
# plugin icon (assets/icon.svg) to assets/icon.png, 256 × 256 on a transparent background. The
# listing draws the icon too, so a new icon needs both. The screenshots inside the listing are
# docs/screenshots/*, so take those first (docs/development.md). Needs Google Chrome or Chromium;
# set CHROME to its binary when it is somewhere else.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
chrome=${CHROME:-}
if [ -z "$chrome" ]; then
  for c in "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" google-chrome chromium chromium-browser; do
    if command -v "$c" >/dev/null 2>&1 || [ -x "$c" ]; then chrome=$c; break; fi
  done
fi
[ -n "$chrome" ] || { echo "render.sh: no Chrome found; set CHROME" >&2; exit 1; }
shot() { # <url> <png> <width,height> [flags]
  url=$1 png=$2 size=$3; shift 3
  "$chrome" --headless=new --disable-gpu --hide-scrollbars --force-color-profile=srgb \
    --force-device-scale-factor=1 --window-size="$size" "$@" --screenshot="$png" "$url" 2>/dev/null
  echo "$png"
}
# File access lets the page read the plugin's name from orca-plugin.json and the screenshots.
# Each image is its own Chrome run, all at once; the script fails when any of them does.
pids=
for page in cover collect board handoff triage; do
  out=listing-$page
  [ "$page" = cover ] && out=cover
  shot "file://$here/listing.html#$page" "$here/../screenshots/$out.png" 1600,1000 \
    --allow-file-access-from-files --virtual-time-budget=3000 &
  pids="$pids $!"
done
shot "file://$here/../../assets/icon.svg" "$here/../../assets/icon.png" 256,256 \
  --default-background-color=00000000 &
pids="$pids $!"
status=0
for pid in $pids; do wait "$pid" || status=1; done
exit $status
