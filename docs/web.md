# Arrivals Web

The web edition runs on ordinary PHP webhosting. It does not need SSH, Node.js, a database or a background process.

## How it works

```
Scanner ─► /.env → 404 ─► ErrorDocument /arrivals/hit.php ─┐
Visitor ─► page loads beacon.js ─► POST /arrivals/hit.php ─┤─► data/events-YYYY-MM-DD.jsonl
                                                            │
Map in the browser ─► every 3 s api.php?cursor=… ◄──────────┘   location from data/geoip.mmdb
```

- `hit.php` records requests that end in an error page (403, 404, 410) and page views sent by `beacon.js`
- `index.php` and `api.php` require a login (HTTP Basic Auth, set in `lib/config.php`)
- The location is looked up when the map asks for data, from the shortened IP

**Limit:** on a static site, HTML files and images are served without PHP. Normal visitors only appear if your pages load `beacon.js`. Bots without JavaScript only appear when they cause an error, which is enough to see scanners and attacks.

## Requirements

- PHP 8 with Apache and `.htaccess` support
- About 130 MB of space for the location database
- SFTP or FTPS access (plain FTP sends passwords and `config.php` unencrypted)

## Setup

1. **Settings.** **Copy** `arrivals/lib/config.example.php` to `arrivals/lib/config.php` and adjust the copy (do not rename it, both files are needed):
   - `password_hash`: leave empty for now; while it is empty the map is locked and `/arrivals/` shows a form that creates this line from a password you choose (step 3)
   - `server_name`: label on the map, for example your domain
   - `server_lat`, `server_lon`: where your server is
   - `error_pages`: your own 404 page, default `/404.html`

   Settings missing from `config.php` fall back to the values in `config.example.php`.

2. **Upload** the `arrivals` folder to the root of your website. Include the hidden `.htaccess` files in `arrivals/`, `lib/` and `data/`. `data/` must be writable for PHP.

3. **Password and location database.** Open `https://<your-domain>/arrivals/`. Arrivals is locked and shows a form: choose a password (at least 12 characters), copy the line `'password_hash' => '$2y$…',` into `lib/config.php` on the server, reload and sign in as `admin`. Only the hash is stored. Then click **Download location database**. The server downloads DB-IP City Lite to `data/geoip.mmdb`. The notice comes back when the database is older than 45 days; click it again to update.

4. **Error pages.** In the `.htaccess` in your website's root:

   ```apache
   ErrorDocument 403 /arrivals/hit.php
   ErrorDocument 404 /arrivals/hit.php
   ErrorDocument 410 /arrivals/hit.php
   ```

   `hit.php` records the request and then shows your normal error page.

5. **Optional: page views.** Add to every page, before `</body>`:

   ```html
   <script src="/arrivals/beacon.js" defer></script>
   ```

   Mention this in your privacy policy, for example: "To detect attacks, we store the pages requested with a shortened IP address (last part removed) on our server for 7 days. No cookies are set and no data is passed on."

## Security

| | |
|---|---|
| Login | HTTP Basic Auth, only over HTTPS: plain HTTP GET is redirected, other methods refused, before a password is checked (`require_https`). Local tests over plain HTTP need `dev_mode` and a loopback client; the Host header never counts. `X-Forwarded-Proto` only counts with `trust_proxy_https` |
| Read key | Optional, for Arrivals Server: read-only access to the API with `X-Arrivals-Key`, stored only as SHA-256 in `read_key_hash`, empty by default |
| HSTS | best set for the whole site at the host (example below). Arrivals can also send it itself with `hsts_max_age`, off by default because it applies to the whole domain |
| Password | `password_hash` must be a hash from `password_hash()`; the locked page creates it. Installations from before 1.11 with a plain `password` keep working, and the map shows the hashed line to replace it. A `password_hash` that is not a hash keeps the map locked |
| Failed logins | after `max_login_failures` (10) wrong passwords within 15 minutes the client gets `429` for 15 minutes. Counters live in `data/auth.json` as keyed hashes, not as addresses, and are forgotten after the window. If they cannot be read or written, logins get `503` instead of unlimited attempts (fail closed); writes go through a temporary file, so a failed write keeps the previous state |
| Headers | `index.php` and `api.php` send them from PHP: CSP `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, Permissions-Policy, COOP/CORP `same-origin`, `Cache-Control: no-store` |
| Cross-site requests | Actions (`POST api.php?action=…`) need the header `X-Arrivals: action`, `Sec-Fetch-Site: same-origin` (if sent) and an `Origin` (if sent) with exactly this site's scheme, host and port |
| Stored files | `lib/` and `data/` blocked; `*.jsonl`, `*.mmdb`, `*.json`, `*.gz`, `*.log` blocked anywhere in the folder. `data_dir` can point outside the web root; the map suggests a writable folder there if the host has one, and moves the existing files on the next visit. If `.htaccess` already blocks the files (open `/arrivals/data/events-<today>.jsonl`: it must say Forbidden), the hint can be hidden with "Don't show again" |
| Privacy | IPs shortened when written; parameter values dropped; path segments that look like e-mail addresses, UUIDs, JWTs, hex keys, random tokens or numbers of 7+ digits replaced by `{email}`, `{uuid}`, `{token}`, `{id}`. Attack detection sees the full address first |
| Retention | day files older than `retention_days` (by the date in the file name) are deleted on the first request or map visit of each day. With cron: `php lib/cleanup.php` |
| Errors | `display_errors` off, `log_errors` on |
| Download | the location database is fetched over HTTPS only, also after redirects |

### Security headers for your website

Arrivals protects its own folder. For the rest of a static site, this `.htaccess` in the web root is a good start (keep your `ErrorDocument` lines):

```apache
RewriteEngine On
RewriteCond %{HTTPS} !=on
RewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [R=301,L]

<IfModule mod_headers.c>
  Header always set Strict-Transport-Security "max-age=86400" "expr=%{HTTPS} == 'on'"
  <If "%{REQUEST_URI} !~ m#^/arrivals/#">
    Header set X-Content-Type-Options "nosniff"
    Header set X-Frame-Options "DENY"
    Header set Referrer-Policy "strict-origin-when-cross-origin"
    Header set Permissions-Policy "camera=(), microphone=(), geolocation=(), payment=(), usb=()"
    Header set Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
  </If>
</IfModule>
```

- The `<If>` leaves `/arrivals/` to Arrivals' stricter headers.
- Raise HSTS to `max-age=31536000` after a week without problems; add `includeSubDomains` only if every subdomain has HTTPS.
- `'unsafe-inline'` for styles allows CSS inside your pages; drop it if all CSS is in files.
- If the HTTPS redirect loops on your host, remove the three Rewrite lines and use the host's "force HTTPS" option.

## Updating

Upload the new `arrivals` folder over the old one, including new folders such as `brand/` (logo and icons, since 1.9.1). If your `config.php` still has a plain `password`, the map offers a `'password_hash' => …` line after sign-in; replace the `password` line with it. The download never contains `lib/config.php` or recorded data, so your password and history stay. Reload the map with Shift + reload afterwards.

## Using the map

- **Dashboard / Kiosk** switch at the top. `?kiosk` in the address always starts in kiosk view.
- **Resizing:** drag the line between map and log, or between map and figures. In kiosk view, drag the top-left corner of the log. The browser remembers the sizes; double-click a line or the corner to restore the default. On screens 21:9 and wider the log sits next to the map.
- **Map:** drag to move, scroll or double-click to zoom, `⌖` puts your server in the middle; a second click shows the whole world. Zoomed in, a finer map is loaded once (about 1 MB, 0.3 MB if the webhosting compresses it). Places are estimated from the IP address, so a point can be off by many kilometres. On touch screens, two fingers zoom and move; tap a point for details.
- **Figures** count from midnight (server time). Attack sources count suspicious requests (scanner paths, attack patterns, scanner tools), whether answered or blocked.
- **Replay** plays back stored days: last 24 hours, 3 days, 7 days or a single day, 2× to 10080×. Click the timeline to jump. If a day cannot be loaded, the replay stops there and offers **Try again**.
- **Polling** stops when the login is no longer valid, waits longer after each error (3 s up to 5 min) and pauses while the tab is in the background. Many failed logins in a short time can get your IP blocked by the host.

## What is stored

One line of JSON per request in `data/events-YYYY-MM-DD.jsonl`:

```json
{"t":1797617437298,"ip":"203.0.113.0","m":"GET","p":"/index.php?id=…","s":404,"c":"attack","x":1}
```

| Field | Meaning |
|---|---|
| `t` | time in milliseconds |
| `ip` | shortened IP |
| `m`, `p`, `s` | method, path with parameter names only, status |
| `c` | `ok`, `client`, `attack`, `blocked` (401/403/410/429) or `error` (5xx) |
| `x` | `1` if the request looked like an attack, whatever the answer was |

Error pages are recorded at most `max_errors_per_minute` times (default 60) per IP and minute, which reduces repeated entries from the same source. Monitor disk usage separately. Files older than `retention_days` (default 7) are deleted.

## API

All calls require the login, or the read key for Arrivals Server (see below).

| Call | Returns |
|---|---|
| `GET api.php?find&cc=DE` or `&path=/x` | newest 500 requests of the last 24 hours from that country or for that path, for the map's filters (login only) |
| `GET api.php?info` | edition, version, retention, storage used and what this instance offers |
| `GET api.php` | today's totals, top 100 requested and suspicious paths, storage used, the last 1,000 requests, attack sources of the last 24 hours, a cursor |
| `GET api.php?cursor=YYYY-MM-DD:offset` | requests since the cursor, oldest first, at most 2,000, and a new cursor. `more: true`: the limit was reached, ask again right away. Goes through all stored days, so `<oldest day>:0` fetches everything without gaps or sampling (from 1.13.1, `catchUp` in `?info`) |
| `GET api.php?summary` | stored days with requests per hour |
| `GET api.php?day=YYYY-MM-DD` | all requests of one day; above 15,000, normal requests are sampled and carry a weight `w` |
| `POST api.php?action=geoip` | downloads the location database (map only) |
| `POST api.php?action=hide-hint` | hides a security hint for every browser (map only) |

### Read key for Arrivals Server

Arrivals Server fetches the data of this site with a read key instead of the password.

1. Click **Server access** at the bottom of the sidebar (or open `/arrivals/?read-key`). The page shows a new key and a line for `lib/config.php`, each with a Copy button; nothing is stored.
2. Put the key into your Arrivals Server, and add the line `'read_key_hash' => '…',` to `lib/config.php`.
3. The server sends the key in the header `X-Arrivals-Key` over HTTPS.

Only the SHA-256 of the key is stored. The key works for the `GET` calls above and nothing else: not for the map, the actions or a new key. Wrong keys count as failed logins (lockout after 10). To revoke access, empty `read_key_hash`; to replace the key, open the page again.

Day files are read line by line and never loaded as a whole.

## Troubleshooting

- **"Too many failed logins" (429):** wait 15 minutes, or delete `data/auth.json` via SFTP or FTPS.
- **"Arrivals is temporarily unavailable" (503) at the login:** Arrivals cannot keep its count of failed logins, so it refuses all logins instead of allowing unlimited guesses. The reason is in the server's error log (lines starting with `Arrivals:`). Usually the data folder is not writable for PHP or the disk is full; if `data/auth.json` is damaged, delete it.
- **Plain HTTP is redirected also on your own computer:** since 1.12 the exception for local tests needs `'dev_mode' => true` in `config.php`. Never set it on a real server.
- **The map redirects to HTTPS and fails:** your site has no certificate yet. Enable HTTPS at your host (recommended) or set `'require_https' => false`.
- **"Arrivals is locked" although a password is set:** since 1.11 the setting `password_hash` must contain a hash. Use the form on the locked page to create the line.
- **Forgot the password:** delete the `password_hash` line from `lib/config.php`; the locked page lets you create a new one.
- **The login prompt keeps coming back:** the server does not pass the `Authorization` header to PHP. The `RewriteRule … E=HTTP_AUTHORIZATION` line in `arrivals/.htaccess` must be there; if it still fails, add `CGIPassAuth On`.
- **Error 500 after uploading:** a line in `arrivals/.htaccess` is not allowed on your hosting. Remove `RewriteOptions Inherit` first, then `CGIPassAuth On` if you added it.
- **Location database download fails:** the map shows the reason.
  - "not writable": set `arrivals/data` to 755 or 775
  - "HTTP 403", "Could not resolve host", "timed out": the hosting blocks outgoing connections
  - "time limit": the PHP time limit is too short
  - Manual way: download "IP to City Lite" in **MMDB** format from [db-ip.com](https://db-ip.com/db/download/ip-to-city-lite), unpack it, rename it to `geoip.mmdb` and upload it to `arrivals/data/`.
- **Map stays empty while the status says Live:** check whether `data/events-<date>.jsonl` appears. If not, the error pages do not point to `/arrivals/hit.php` or `data/` is not writable.
- **Entries with "Unknown":** the location database has no place for that IP. They are counted but not drawn.

## Tests

`tests/run.sh` builds the package, installs it in a temporary folder, starts PHP's built-in server and runs `tests/security.php` (login, lockout, locked setup, headers, blocked files, cross-site protection, privacy, rate limit, retention, HTTPS, data folder, top paths, search history, filter search over 24 hours, catching up with an old cursor and storage totals) and `tests/unit.php` (path redaction, HTTPS detection, rate limit with a fixed clock, days of the last 24 hours when the clocks change). It needs only PHP 8 and runs in CI on every push. `tests/run-ui.sh` checks the map and the kiosk view in Chrome with sample data (Node.js 22, no packages); it is started by hand.

Limit: the built-in server does not read `.htaccess`; `docs/router.php` imitates its rules. Check the Apache side once on a real host (`/arrivals/lib/config.php` and `/arrivals/data/` must answer 403).

## Local testing

The built-in PHP server does not support `ErrorDocument`, so a small router imitates it:

```sh
scripts/build-web.sh
mkdir -p /tmp/site && cp -R dist/arrivals /tmp/site/
cp /tmp/site/arrivals/lib/config.example.php /tmp/site/arrivals/lib/config.php   # set a test password and 'dev_mode' => true
php -S 127.0.0.1:8099 -t /tmp/site docs/router.php
```

Then open `http://127.0.0.1:8099/arrivals/` and request a few missing pages such as `/.env`.

## Checking a website from outside

After the setup, an update or a change of the folders (macOS and Linux, needs `curl`; only for your own websites):

```sh
scripts/check-site.sh example.com
```

It sends 5 requests, 5 seconds apart, and shows status codes, never the contents of a file. It stops by itself when the host seems to block it. `--full` also looks for forgotten files such as `/.env` and backups; hosts may take that for an attack and block your connection for a while, so use it rarely and over mobile data. `UNSAFE` means something is open that must not be, `CHECK` is worth a look. Requests that end in an error page appear on the map, which shows that recording works. The script does not find weak passwords, outdated software or holes in other parts of the website.
