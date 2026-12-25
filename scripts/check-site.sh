#!/bin/sh
# Checks from outside whether a website with Arrivals Web is set up safely.
#
#   scripts/check-site.sh example.com           5 requests, 5 seconds apart
#   scripts/check-site.sh --full example.com    also looks for forgotten files, about 15 requests more
#
# Only for your own websites. It shows status codes, never the contents of a file.
# --full asks for addresses like /.env, as attackers do. Hosts may block your internet connection for
# that, so use it rarely and over another connection (mobile data).
# The check stops by itself as soon as the host seems to slow it down or block it.
set -u
folder="${ARRIVALS_FOLDER:-arrivals}"
pause="${CHECK_PAUSE:-5}"
full=0
[ "${1:-}" = "--full" ] && { full=1; shift; }

if [ $# -eq 0 ] || [ "$1" = "-h" ] || [ "$1" = "--help" ]; then
  echo "Usage: $0 [--full] example.com [more-domains ...]"
  echo "Other folder than /arrivals/: ARRIVALS_FOLDER=map $0 example.com"
  exit 2
fi
command -v curl >/dev/null || { echo "curl is missing"; exit 2; }

tmp=$(mktemp -d) || exit 2
trap 'rm -rf "$tmp"' EXIT
trap 'exit 130' INT TERM
all=0

line() { printf '  %-6s %s\n' "$1" "$2"; }
ok()   { line ok "$1"; }
warn() { line CHECK "$1"; warns=$((warns + 1)); }
bad()  { line UNSAFE "$1"; bads=$((bads + 1)); }
get()  { curl -A "Arrivals-check" -s -m 15 "$@" 2>/dev/null; }

# Sets $code. Ends the whole check when the host refuses to answer: going on would make it worse.
ask() {
  sleep "$pause"
  code=$(get -o /dev/null -w '%{http_code}' "$1")
  case "$code" in
    000|429)
      line STOP "no regular answer any more ($code). The host may be blocking you."
      echo "  Do not start the check again now. Wait 30 minutes, or use mobile data."
      exit 3 ;;
  esac
}

# $1 = path that must be closed
closed() {
  ask "$base/$1"
  case "$code" in
    401|403|404|410) ok "closed: /$1 ($code)" ;;
    200)
      # Some websites answer everything with 200; only then is one more request needed
      if [ -z "$missing" ]; then ask "$base/arrivals-check-missing-page"; missing=$code; fi
      if [ "$missing" = 200 ]; then warn "/$1 answers 200, but so does every missing page here; look at it in the browser"
      else bad "reachable: /$1"; fi ;;
    *) warn "/$1 answers $code" ;;
  esac
}

check() {
  # Accepts example.com, https://example.com/ and https://example.com/page
  host=$(printf '%s' "$1" | sed -e 's#^[a-zA-Z]*://##' -e 's#/.*$##' | tr 'A-Z' 'a-z')
  case "$host" in ''|*[!a-z0-9.:-]*|-*) echo "Not a domain: $1"; all=1; return ;; esac
  warns=0
  bads=0
  missing=
  echo
  echo "$host"

  # Start page; follows a redirect to or from www
  final=$(get -L -o "$tmp/page" -D "$tmp/head" --max-redirs 5 -w '%{http_code} %{url_effective}' "https://$host/")
  status=${final%% *}
  if [ "$status" = 000 ] || [ -z "$status" ]; then
    bad "no answer over HTTPS (address wrong, website down, certificate invalid, or you are blocked)"
    all=1
    return
  fi
  target=$(printf '%s' "${final#* }" | sed -e 's#^[a-zA-Z]*://##' -e 's#/.*$##')
  case "${final#* }" in https://*) ok "HTTPS works, certificate valid" ;; *) bad "the website leaves HTTPS: ${final#* }" ;; esac
  if [ "$target" != "$host" ]; then
    line "" "redirects to $target, checking that one (use it for Arrivals Server as well)"
    host=$target
  fi
  base="https://$host"
  case "$status" in 200) ;; *) warn "start page answers $status" ;; esac
  if grep -q "$folder/beacon\.js" "$tmp/page" 2>/dev/null; then ok "start page reports page views (beacon.js)"
  else warn "start page does not load /$folder/beacon.js, so page views are not counted"; fi
  for h in Strict-Transport-Security X-Content-Type-Options Content-Security-Policy; do
    if grep -qi "^$h:" "$tmp/head"; then ok "header $h"; else warn "header $h is missing"; fi
  done

  sleep "$pause"
  where=$(get -o /dev/null -w '%{redirect_url}' "http://$host/")
  case "$where" in https://*) ok "HTTP is redirected to HTTPS" ;; *) warn "HTTP is not redirected to HTTPS" ;; esac

  ask "$base/$folder/"
  case "$code" in
    401) ok "map asks for the login" ;;
    503) warn "map is locked: no password set yet" ;;
    404) warn "no Arrivals in /$folder/" ;;
    500) warn "map answers 500: is lib/config.example.php still there, and is lib/config.php written correctly?" ;;
    200) bad "map opens without login" ;;
    *) warn "map answers $code instead of 401" ;;
  esac
  closed "$folder/lib/config.php"
  closed "$folder/data/"

  if [ $full = 1 ]; then
    for path in "$folder/api.php" "$folder/lib/" "$folder/data/events-$(date +%Y-%m-%d).jsonl" "$folder/data/auth.json" \
      "$folder/lib/config.php.bak" "$folder/lib/config.php~" .env .git/config .htaccess arrivals-web.zip backup.zip livemap/; do
      closed "$path"
    done
  fi

  if [ $bads -gt 0 ]; then echo "  => $bads unsafe, $warns to check"; all=1
  elif [ $warns -gt 0 ]; then echo "  => nothing unsafe found, $warns to check"
  else echo "  => all fine"; fi
}

if [ $full = 1 ]; then
  echo "Full check: some requests look like an attack, your host may block this connection for a while."
  echo "Better over mobile data. Starts in 10 seconds, Ctrl+C cancels."
  sleep "${CHECK_WAIT:-10}"
fi
first=1
for domain in "$@"; do
  [ $first = 1 ] || sleep "$pause"
  first=0
  check "$domain"
done
exit $all
