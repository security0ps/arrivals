#!/bin/sh
# Browser tests for the map and the kiosk view, with the demo's sample data.
# Needs Node 22 or newer and Chrome or Chromium (CHROME=/path/to/chrome if it is not found); no packages.
set -eu
cd "$(dirname "$0")/.."
scripts/build-demo.sh >/dev/null
exec node tests/ui.mjs
