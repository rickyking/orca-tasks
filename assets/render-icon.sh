#!/bin/sh
# Renders the plugin icon (assets/icon.svg) to assets/icon.png, 256 × 256 with a transparent
# background. Needs Google Chrome or Chromium; set CHROME to its binary when it is somewhere else.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
chrome=${CHROME:-}
if [ -z "$chrome" ]; then
  for c in "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" google-chrome chromium chromium-browser; do
    if command -v "$c" >/dev/null 2>&1 || [ -x "$c" ]; then chrome=$c; break; fi
  done
fi
[ -n "$chrome" ] || { echo "render-icon.sh: no Chrome found; set CHROME" >&2; exit 1; }
"$chrome" --headless=new --disable-gpu --hide-scrollbars --force-color-profile=srgb \
  --default-background-color=00000000 --force-device-scale-factor=1 --window-size=256,256 \
  --screenshot="$here/icon.png" "file://$here/icon.svg" 2>/dev/null
echo "$here/icon.png"
