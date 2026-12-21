#!/bin/sh
# Checks a release ZIP before it is published: required files present, no private data inside.
# Usage: scripts/verify-package.sh dist/arrivals-web-<version>.zip
set -eu
zip="$1"
list=$(unzip -Z1 "$zip")
fail=0

for f in arrivals/index.php arrivals/api.php arrivals/hit.php arrivals/beacon.js arrivals/app.html \
         arrivals/.htaccess arrivals/lib/.htaccess arrivals/data/.htaccess arrivals/lib/arrivals.php \
         arrivals/lib/config.example.php arrivals/js/app.js arrivals/js/copy.js arrivals/brand/favicon.svg; do
  echo "$list" | grep -qx "$f" || { echo "missing: $f"; fail=1; }
done

# Private settings, recorded data and system files must never be shipped
bad=$(echo "$list" | grep -E '(^|/)lib/config\.php$|\.jsonl$|\.mmdb$|(^|/)data/[^/]+$|(^|/)\.DS_Store$|(^|/)\.git/|\.env$' | grep -vx 'arrivals/data/.htaccess' || true)
[ -z "$bad" ] || { echo "must not be in the package:"; echo "$bad"; fail=1; }

# The example settings must not contain a password
unzip -p "$zip" arrivals/lib/config.example.php | grep -Eq "'password_hash' => ''," \
  || { echo "config.example.php: password_hash is not empty"; fail=1; }
unzip -p "$zip" arrivals/lib/config.example.php | grep -Eq "'read_key_hash' => ''," \
  || { echo "config.example.php: read_key_hash is not empty"; fail=1; }
unzip -p "$zip" arrivals/lib/arrivals.php arrivals/app.html | grep -q "@VERSION@" \
  && { echo "version not set by the build"; fail=1; }

[ $fail -eq 0 ] && echo "package ok: $zip ($(echo "$list" | wc -l | tr -d ' ') entries)"
exit $fail
