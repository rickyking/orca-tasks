#!/bin/sh
# Renders the flyer (docs/flyer/flyer.html) to the plugin page's cover, docs/screenshots/cover.png,
# at 1600 × 1000 in its light theme, and the plugin icon (assets/icon.svg) to assets/icon.png,
# 256 × 256 on a transparent background. The flyer draws the icon too, so a new icon needs both.
# Needs Google Chrome or Chromium; set CHROME to its binary when it is somewhere else.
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
shot "file://$here/flyer.html#cover" "$here/../screenshots/cover.png" 1600,1000 \
  --blink-settings=preferredColorScheme=1 --virtual-time-budget=3000
shot "file://$here/../../assets/icon.svg" "$here/../../assets/icon.png" 256,256 \
  --default-background-color=00000000
