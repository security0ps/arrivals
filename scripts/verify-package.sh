#!/bin/sh
# Checks a release ZIP before it is published: required files present, no private data inside.
# Usage: scripts/verify-package.sh dist/arrivals-web-<version>.zip
set -eu
zip="$1"
root=$(cd "$(dirname "$0")/.." && pwd)
list=$(unzip -Z1 "$zip")
fail=0
grep -Eq '^Copyright [(]c[)] [0-9]{4} security0ps$' "$root/LICENSE" || { echo "unexpected project attribution"; fail=1; }

for f in arrivals/LICENSE.txt arrivals/THIRD_PARTY.md arrivals/lib/MaxMind/LICENSE arrivals/vendor/d3-array-LICENSE.txt arrivals/vendor/d3-geo-LICENSE.txt \
         arrivals/index.php arrivals/api.php arrivals/hit.php arrivals/beacon.js arrivals/app.html \
         arrivals/.htaccess arrivals/lib/.htaccess arrivals/data/.htaccess arrivals/lib/arrivals.php \
         arrivals/lib/config.example.php arrivals/js/app.js arrivals/js/world-detail.js arrivals/js/copy.js arrivals/brand/favicon.svg; do
  echo "$list" | grep -Fqx "$f" || { echo "missing: $f"; fail=1; }
done

# Compare notices to their original files, including the complete permission text.
for pair in LICENSE:LICENSE.txt THIRD_PARTY.md:THIRD_PARTY.md web/lib/MaxMind/LICENSE:lib/MaxMind/LICENSE \
            ui/vendor/d3-array-LICENSE.txt:vendor/d3-array-LICENSE.txt ui/vendor/d3-geo-LICENSE.txt:vendor/d3-geo-LICENSE.txt; do
  unzip -p "$zip" "arrivals/${pair#*:}" | cmp -s - "$root/${pair%:*}" || { echo "notice mismatch: ${pair#*:}"; fail=1; }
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
