#!/bin/sh
# Security regression tests for Arrivals Web. Needs only PHP 8 (CLI with the built-in server).
# Builds the package, installs it in a temporary site and runs tests/security.php and tests/unit.php.
# Apache-only behaviour (.htaccess, mod_headers) is emulated by docs/router.php and is not covered here.
set -eu
cd "$(dirname "$0")/.."
scripts/build-web.sh 0.0.0-test >/dev/null
site=$(mktemp -d)
pid=""
trap 'kill $pid 2>/dev/null || true; rm -rf "$site"' EXIT
cp -R dist/arrivals "$site/"
echo '<!doctype html><title>404</title><h1>Own 404</h1>' > "$site/404.html"
port=$((20000 + $$ % 20000))
ext=$((port + 1))
# Both servers listen on the loopback address only, never on the local network.
# The second one pretends every request comes from outside, for the HTTPS tests.
# The tests replace config.php between requests, sometimes within the same second.
# Each server must read the current fixture even when the runner enables CLI OPcache.
php -d opcache.enable_cli=0 -d opcache.enable=0 -S 127.0.0.1:$port -t "$site" docs/router.php >/dev/null 2>&1 &
pid=$!
php -d opcache.enable_cli=0 -d opcache.enable=0 -S 127.0.0.1:$ext -t "$site" tests/external-router.php >/dev/null 2>&1 &
pid="$pid $!"
sleep 1
php tests/security.php "$site" "http://127.0.0.1:$port" "http://127.0.0.1:$ext"
php tests/unit.php "$site"
