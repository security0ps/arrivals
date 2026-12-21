#!/bin/sh
# Builds the web edition: dist/arrivals/ (ready to upload) and dist/arrivals-web-<version>.zip
# Usage: scripts/build-web.sh [version]     (default: contents of web/VERSION)
set -eu
cd "$(dirname "$0")/.."
version="${1:-$(cat web/VERSION)}"
out=dist/arrivals

rm -rf "$out" "dist/arrivals-web-$version.zip"
mkdir -p "$out"
cp -R web/. "$out/"
cp -R ui/. "$out/"
cp LICENSE "$out/LICENSE.txt"
cp THIRD_PARTY.md "$out/THIRD_PARTY.md"
rm -f "$out/VERSION" "$out/lib/config.php"
find "$out/data" -type f ! -name .htaccess -delete
find "$out" -name .DS_Store -delete

# Version in PHP (api.php?info) and on the map's scripts and styles, so browsers load the new files
# after an update instead of old copies from their cache
sed "s/@VERSION@/$version/" "$out/lib/arrivals.php" > "$out/lib/arrivals.php.tmp" && mv "$out/lib/arrivals.php.tmp" "$out/lib/arrivals.php"
sed "s/@VERSION@/$version/" "$out/app.html" > "$out/app.html.tmp" && mv "$out/app.html.tmp" "$out/app.html"
sed -E "s/(href=\"style\.css|src=\"(js|vendor)\/[^\"]+\.js)\"/\1?v=$version\"/g" "$out/app.html" > "$out/app.html.tmp" && mv "$out/app.html.tmp" "$out/app.html"

(cd dist && zip -qr "arrivals-web-$version.zip" arrivals)
echo "dist/arrivals-web-$version.zip"
