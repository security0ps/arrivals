#!/bin/sh
# Builds the demo with sample data (no server needed): dist/demo/, used for GitHub Pages
set -eu
cd "$(dirname "$0")/.."
out=dist/demo
rm -rf "$out"
mkdir -p "$out"
cp -R ui/. "$out/"
cp LICENSE "$out/LICENSE.txt"
cp THIRD_PARTY.md "$out/THIRD_PARTY.md"
echo 'window.ARRIVALS_DEMO = true;' > "$out/js/demo-mode.js"
sed -e 's#<title>Arrivals</title>#<title>Arrivals demo</title>#' \
    -e 's#<script src="js/demo.js"></script>#<script src="js/demo.js"></script> <script src="js/demo-mode.js"></script>#' \
    -e "s#@VERSION@#$(cat web/VERSION) (demo)#" \
    -e 's#<span id="serverAccess">.*</span></span>#</span>#' \
    ui/app.html > "$out/index.html"
rm "$out/app.html"
# Fail the build if a distribution notice is missing or changed.
cmp LICENSE "$out/LICENSE.txt"
cmp THIRD_PARTY.md "$out/THIRD_PARTY.md"
for notice in d3-array-LICENSE.txt d3-geo-LICENSE.txt; do
    cmp "ui/vendor/$notice" "$out/vendor/$notice"
done
echo "$out/index.html"
