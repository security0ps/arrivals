# Changelog

Arrivals has two editions: Web (lean, for any PHP webhosting) and Server (planned; central map for several sources).

## Arrivals Web

### 1.14.0 – 2026-12-25

- The map zooms in up to 15× (before 5×). A finer map keeps the coasts sharp; it is loaded only when somebody zooms in
- `⌖` puts the server in the middle of the map; a second click shows the whole world
- The place in the middle of the map stays there when the map changes its size: kiosk view, full screen, other window sizes. Before, a zoomed-in map moved away, at 15× out of sight
- Kiosk view: the floating log no longer covers the legend. Without room beside the log, the legend sits above it
- A missing `lib/config.example.php` (renamed instead of copied) is explained on the map's page; before, there was only error 500. Visitors of the website see a plain error page as usual
- `scripts/check-site.sh example.com` checks from outside whether a website with Arrivals is set up safely: login, blocked folders, HTTPS, security headers and `beacon.js`. 5 slow requests; `--full` also looks for forgotten files and backups
- Lists (replay period and speed, attack sources, top paths) have their own arrow with the same distance to the edge in every browser
- Server access: says clearly that the key belongs into the key file on Arrivals Server and the `read_key_hash` line into `config.php` of the website
- The shared interface is prepared for several websites in Arrivals Server; nothing changes in Arrivals Web
- Browser tests for the map and the kiosk view: `tests/run-ui.sh`
- After a restart of the view (replay, longer break) requests from before no longer appear late
- Tests: the rate limit test repeats once if a slow machine runs into the next minute, instead of failing

### 1.13.1 – 2026-12-22

- Country and path filters now include the last 24 hours. Before, a country from "Attack sources" (which counts 24 hours) could show an empty log, because the browser only holds the latest requests of today. The map now asks the server for the newest 500 matching requests of the last 24 hours (`api.php?find`, login only, not with the read key) and adds them to the log; the totals stay as they are. The log says "includes the last 24 hours", and shows the weekday when it holds requests from before today
- The filter keeps the last 24 hours when the log starts over: after a replay, after more than a minute in a background tab and at midnight. A search still loading when a replay starts no longer puts live requests into the replay's log. When the browser shortens its log, requests matching the active filter stay
- Fetching with an old cursor (`api.php?cursor=`) no longer skips requests: an answer holds up to 2,000, `more` says that there are further ones, and the cursor goes through every stored day in turn. Before, everything beyond 2,000 requests of the cursor's day, and all days between that day and today, were left out. Needed for Arrivals Server; `api.php?info` reports it as `catchUp`
- Replay of very busy days (more than about 15,000 requests) counts exactly. The last group of the sample carried the full weight, so the total could be a few requests too high, for example 15,002 instead of 15,001. The stored data was always right
- "Last 24 hours" goes by calendar days: when the clocks change, no day is left out or read twice
- Tests: the rate-limit test no longer fails when it runs across a minute change. `ar_rate_ok()` takes an optional time for tests (the limit itself is unchanged); new unit tests with a fixed clock cover the limit, the minute change and separate counters per IP and kind. The security tests restore their settings at the end, so the unit tests use the normal data folder. 31 new tests (131 in total)

### 1.13.0 – 2026-12-21 · Traffic Explorer

- Filter by country: click a point on the map, a country in "Top countries" or "Attack sources", or a place in the log. A chip above the log shows the filter; a second click or the chip shows all again. On phones a tap on a point offers a button
- Filter by path: click a path in "Top paths" or in the log
- Search above the log: path, IP, place, country, method or status, over the latest 2,000 requests kept in the browser (the first load brings the latest 1,000)
- Filters work together with the status legend and apply to the log, the arcs and the points on the map; "Clear filters" resets all
- Top paths: the most requested and the most suspicious paths of today (or of the replayed period), switchable. The server sends the top 100 of each; very busy days drop one-off paths first
- Replay: drag across the timeline to replay only that period ("Marked: …" in the period list); a click still jumps
- Storage used (stored days and location database) in the sidebar footer and in `api.php?info`
- New screenshot. 7 new tests (100 in total)

### 1.12.0 – 2026-12-20

This version changes local HTTP testing and updates the distribution packages.

- Web and demo packages include the project license and third-party notices. The dashboard and API are unchanged from the earlier 1.12.0 build. Use the checksum distributed with the new ZIP.
- Failed-login counters fail closed: if `data/auth.json` cannot be read or written (folder not writable, disk full, damaged file), the password login and the read key answer `503` with `no-store` instead of allowing unlimited guesses. The reason goes to the server's error log only. Writes go through a temporary file, so a failed write keeps the previous state; a damaged file is kept and can be deleted to reset. Counters are only written when they change
- HTTPS: plain HTTP for local tests now needs `'dev_mode' => true` (default off) and a loopback client. The Host header no longer counts as proof of a local client, and behind a host's proxy where every request seems to come from 127.0.0.1 HTTPS stays enforced
- Cross-site protection: an `Origin` header must match this site's scheme, host and port exactly (before: host only); `Origin: null` is refused
- Tests: both test servers listen on 127.0.0.1 only; requests from outside are simulated by `tests/external-router.php`. 14 new tests (93 in total)
- Demo: the public demo is on Netlify (linked in the README); the GitHub Pages workflow only runs when started by hand
- Docs: upload over SFTP or FTPS rather than plain FTP

### 1.11.3 – 2026-12-20

- Footer of the sidebar: version, link to the GitHub repository and "Server access", which opens the read-key page (hidden in kiosk mode; the demo shows no "Server access")
- Read-key page: "Copy" buttons for the key and the config line

### 1.11.2 – 2026-12-20

- Read key for Arrivals Server: `/arrivals/?read-key` creates a key and the line `read_key_hash` for `config.php`. With the header `X-Arrivals-Key` it allows only reading the API (data, replay, `?info`), never the map, actions or new keys. Stored as SHA-256; wrong keys count as failed logins
- `api.php?info`: edition, version and capabilities, for Arrivals Server
- "Don't show again" is saved on the server (`data/settings.json`, only a hash of the hint), so the hint stays hidden in every browser
- Scripts and styles carry the version in their address (`app.js?v=1.11.2`): after an update browsers load the new files instead of cached ones. Before, a new button could do nothing until a hard reload
- 20 new tests (78 in total)

### 1.11.1 – 2026-12-20

- The data-folder hint can be hidden for good ("Don't show again", per browser). It returns only if the hint text changes, for example after moving to another host

### 1.11.0 – 2026-12-19

Hardening after a second, independent review. No known vulnerability was fixed; these reduce risk.

- New installations store only a password hash (`password_hash`). While none is set, `/arrivals/` is locked and shows a form that creates the line for `config.php` (nothing is stored). Plain `password` lines from older versions keep working, with the hashed line offered on the map
- HTTPS: `X-Forwarded-Proto` is only trusted with `trust_proxy_https`; optional HSTS from Arrivals (`hsts_max_age`, off by default); docs on site-wide HSTS
- Data folder: the map suggests a writable folder outside the web root if the host has one; after setting `data_dir` the files move there on the next visit
- Retention: expired days are deleted once per day, judged by the date in the file name (before: 1 in 200 requests, by file time); `lib/cleanup.php` for cron
- Privacy: e-mail addresses, UUIDs, JWTs, hex keys, random tokens and long numbers in paths are replaced (`/reset/{token}`)
- CI: GitHub Actions pinned to commit hashes, read-only token by default, write rights only in the release and Pages jobs, no stored checkout credentials
- Release: package checked for private files (`scripts/verify-package.sh`) and published with a SHA-256 checksum
- Tests: `tests/run.sh` with 43 security and 15 unit tests, run on every push

Remaining limits: `.htaccess` rules are emulated in the tests, not run; Basic Auth has no logout; the data folder stays inside the web root unless the host offers one outside.

### 1.10.0 – 2026-12-19

Security update, based on a review of a live installation.

- Security headers from PHP for the map and its API: strict Content-Security-Policy, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer`, Permissions-Policy, COOP/CORP
- Login only over HTTPS (plain HTTP is redirected; `require_https`)
- Password can be stored as a hash; with a plain password the map shows the line to paste into `config.php`. Plain passwords keep working
- Lock for 15 minutes after 10 wrong passwords within 15 minutes (`max_login_failures`); the map waits instead of retrying
- Downloading the location database only accepts requests from the map itself (cross-site request protection)
- Data files (`*.jsonl`, `*.mmdb`, …) blocked anywhere in the folder; new `data_dir` setting to keep data outside the web root
- PHP errors are logged, never shown to visitors
- Location database downloaded over HTTPS only
- Docs: security section and an example `.htaccess` with security headers for the rest of a website

### 1.9.3 – 2026-12-19

- Favicon on a transparent background: dark on light browser themes, light on dark ones; PNG/ICO fallbacks in a grey that reads on both
- README rewritten as a step-by-step guide, with notes on counting page views

### 1.9.2 – 2026-12-19

- Resizable layout: drag the line between map and log, and between map and figures; in kiosk view drag the top-left corner of the log. Sizes are kept per browser, a double-click restores the default
- Very wide screens (21:9 and wider): the log becomes a full-height column next to the map
- Log columns follow the width of the log box: in a narrow box source IP and method give way, long paths and places end with "…"; no more sideways scrolling
- Kiosk log is wider by default on large screens
- Phone: the log scrolls with the page and its header stays on top, rows no longer show through above it

### 1.9.1 – 2026-12-18

- New logo "Orbit": full wordmark in the header, only the symbol on screens up to 420 px
- Favicon (ICO, PNG, SVG) and Apple touch icon instead of the green dot; all files in `brand/`
- Long server names are shortened with "…" instead of widening the page
- Kiosk view: during a replay the panels move below the replay bar instead of covering it

### 1.9.0 – 2026-12-18

- Renamed from LiveMap to Arrivals; settings now in `lib/config.php` created from `config.example.php`, so an update never overwrites the password
- Parameter values are no longer stored, only their names
- Error pages are recorded at most 60 times per IP and minute (`max_errors_per_minute`)
- Day files are read line by line instead of being loaded as a whole (busiest test day: 33 MB → 2.4 MB)
- Replay: a day that cannot be loaded is retried, then shown with "Try again" instead of as a day without traffic
- Attack sources count suspicious requests only; an ordinary 403 is no longer an attack

### 1.8 – 2026-12-18

- Polling stops on an invalid login, backs off after errors and pauses in background tabs
- Attack sources for 15 minutes, 1 hour or 24 hours
- Phone layout: two-finger zoom, tap for details, compact figures and log

### 1.7 – 2026-12-18

- Replay of up to 7 days with an hourly timeline, speeds up to 10080×, days loaded on demand and sampled above 15,000 requests
- Attacks and blocked requests drawn heavier, with a ring at start and impact

### 1.6 and earlier – 2026-12-17/18

- Dashboard and kiosk views, zoom with the mouse wheel, map centred on the continents
- Layout with full-width map, figures and log table
- 24-hour replay, location database download from the server
- First PHP version for webhosting
