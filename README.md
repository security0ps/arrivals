<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg">
    <img src="docs/logo-light.svg" alt="Arrivals" height="40">
  </picture>
</h1>

**A live map of incoming website traffic.** Arrivals draws each reported page view or configured HTTP error as an arc from an estimated location to your server. See which pages visitors open and spot unusual requests in the log.

Arrivals runs on ordinary PHP webhosting. No SSH, no Node.js, no database, no Docker.

**[Try the demo](https://arrivals-livemap.netlify.app/)** (sample data, runs in your browser)

![Arrivals dashboard](docs/screenshot.png)

## What you get in Arrivals Web 1.14.0

- **Live map** of requests, coloured by status: normal, client error, attack, blocked, server error. Attacks are drawn heavier and leave a ring where they hit. Zoom in up to 15×, one click puts your server in the middle
- **Log** of the latest requests with time, place, path and status, **searchable** and filterable by country, path and status
- **Figures** for today, top countries, **top requested and suspicious paths**, and the top attack sources of the last 15 minutes, hour or 24 hours
- **Replay** of the last 7 days at up to 10080× speed, with an hourly timeline to jump to any moment or to mark a period
- **Dashboard and kiosk view** for a wall monitor, resizable, with a layout for 21:9 screens
- **Phone layout** with two-finger zoom
- **Privacy by design:** shortened IP addresses, no cookies, nothing sent to third parties
- **Secure by default:** strict security headers, HTTPS-only login, hashed password, lock after failed logins

## Requirements

- PHP 8 on Apache with `.htaccess` support (almost every shared hosting, for example Hetzner, IONOS, all-inkl, Strato)
- About 130 MB of space for the location database
- SFTP or FTPS access to your webspace (plain FTP sends your password and `config.php` unencrypted)

## Setup in 5 steps

### 1. Download

Download `arrivals-web-<version>.zip` from [Releases](../../releases) and unpack it on your computer. You get a folder called `arrivals`.

### 2. Settings

In `arrivals/lib/`, **copy** `config.example.php` to `config.php` and adjust the copy. Do not rename it: Arrivals needs both files, the example holds the default settings.

```php
'server_name' => 'example.com',   // label on the map
'server_lat'  => 49.45,           // where your server is
'server_lon'  => 11.08,
```

Leave `password_hash` empty for now – step 4 creates it. Keep `config.php` out of Git and backups you share.

### 3. Upload

Upload the whole `arrivals` folder to the root of your website, next to your `index.html`, preferably over SFTP or FTPS:

```
your-webspace/
├── index.html
├── .htaccess          ← you edit this in step 5
└── arrivals/          ← upload this folder
    ├── .htaccess      ← hidden files: switch on "show hidden files" in your FTP program
    ├── lib/
    ├── data/          ← must be writable for PHP (usually it is)
    └── …
```

### 4. Set the password and open the map

Go to `https://example.com/arrivals/`. As long as no password is set, Arrivals is locked and shows a small form: choose a password (at least 12 characters) and it shows you a line like

```php
'password_hash' => '$2y$10$…',
```

Paste that line into `lib/config.php` on the server (replacing the empty one), reload, and sign in with user `admin` and your password. Only the hash is stored, never the password itself. No command line needed.

Then click **Download location database**. Your server downloads the free DB-IP City Lite database (about a minute). Without it, requests are counted but cannot be placed on the map.

### 5. Send errors to Arrivals

Add these lines to the `.htaccess` in the root of your website (create the file if there is none):

```apache
ErrorDocument 403 /arrivals/hit.php
ErrorDocument 404 /arrivals/hit.php
ErrorDocument 410 /arrivals/hit.php
```

From now on every 403, 404 and 410 lands on the map – that is where scanners and bots show up. Your visitors still see your normal error page.

**Test:** open `https://example.com/.env`. It should appear on the map within a few seconds.

## Counting page views (optional)

Error pages only show requests that fail. To see your normal visitors and **which page they opened**, add this line to your pages, just before `</body>`:

```html
<script src="/arrivals/beacon.js" defer></script>
```

**Does it have to be on every page?** Yes, on every page you want to see. The beacon reports the page it is loaded on. If it is only in `index.html`, you only see visits to the start page.

- **Site with a shared template or footer** (WordPress theme, Hugo, Jekyll, PHP include): add the line once to the template, done.
- **Plain HTML files:** add it to each file. Pages without it are simply not counted.
- **Single-page apps** that change the address without loading a new page: only the first page is counted.

**What is recorded:** the path of the page (`/blog/my-post`, without anything after `?`), the time and the shortened IP address. You know which page was opened and roughly from where – not who opened it.

**Privacy policy:** mention it, for example:

> To detect attacks, we store the pages requested with a shortened IP address (last part removed) on our own server for 7 days. No cookies are set and no data is passed on.

## Updating

1. Download the new ZIP from [Releases](../../releases) and unpack it.
2. Back up your settings and data. Merge the new files into the existing folder using SFTP or FTPS. Keep your local configuration and history.
3. Reload the map. Scripts carry the version in their address, so the browser loads the new ones by itself.

The ZIP omits `lib/config.php` and includes only `.htaccess` inside `data/`. Avoid sync options that delete files missing from the ZIP.

## Using the map

| | |
|---|---|
| **Move and zoom** | drag, scroll or double-click; `⌖` centers on your server, again for the whole world; two fingers on phones |
| **Dashboard / Kiosk** | switch at the top; `?kiosk` in the address starts in kiosk view |
| **Resize** | drag the line between map and log or sidebar; in kiosk view the top-left corner of the log; double-click to reset |
| **Legend** | click a status to hide or show it |
| **Filter by country** | click a point on the map, a country in the lists or a place in the log; the log then includes the last 24 hours. Click again or on the chip to show all |
| **Filter by path** | click a path in "Top paths" or in the log |
| **Search** | type above the log: path, IP, place, country or status, over the latest 2,000 requests in the browser |
| **Replay** | pick last 24 hours, 3 days, 7 days or one day; click the timeline to jump, drag across it to replay only that period |
| **Details** | hover or tap a point on the map |

## Security

- **Login:** HTTP Basic Auth over HTTPS only (plain HTTP is redirected before a password is sent). New installations store only a password hash; older plain passwords keep working and the map offers the hashed line to replace them. After 10 wrong passwords within 15 minutes the client is locked out for 15 minutes.
- **Headers:** the map and its API send a strict Content-Security-Policy (nothing from other sites, no inline code), `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer` and a restrictive Permissions-Policy – from PHP, so they work on any host.
- **Stored data:** `lib/` and `data/` are blocked by `.htaccess`; data files are also blocked anywhere else in the folder. If your host has a writable folder outside the web root, the map suggests it; set `data_dir` in `config.php` and the files move there on the next visit.
- **Privacy:** IP addresses are shortened, parameter values dropped, and path segments that look like e-mail addresses, UUIDs, long IDs or tokens are replaced (`/reset/{token}`). Days older than `retention_days` are deleted on the first request of each day; with cron you can also run `php lib/cleanup.php` daily.
- **Admin actions:** downloading the location database and hiding a hint only accept requests from the map itself (protection against cross-site requests).
- **Read key (optional):** for Arrivals Server, read-only access to the data without the password; stored only as a hash, empty by default. See [docs/web.md](docs/web.md#read-key-for-arrivals-server).
- **Errors** are written to the server log, never shown to visitors.
- **Your website:** Arrivals does not set headers for the rest of your site. An example `.htaccess` with security headers for a static site is in [docs/web.md](docs/web.md#security-headers-for-your-website).

- **Tested:** `tests/run.sh` checks login, lockout (including storage failures), locked setup, read key, headers, blocked files, privacy, rate limits, retention and HTTPS on every push. Release ZIPs are checked for private files and published with a SHA-256 checksum; GitHub Actions are pinned to commit hashes with minimal permissions.

Found a security problem? Please report it privately instead of opening a public issue.

## FAQ

**Which requests show up?**
On static sites, files are served without PHP, so Arrivals sees error pages (always) and page views from `beacon.js` (if included). Bots without JavaScript only appear when they cause an error – which is exactly how you see scanners.

**Why do I see a 404 for `/favicon.ico` on every visit?**
Browsers ask for it automatically. If your site has no favicon, each visit creates a 404. Add a `favicon.ico` to the root of your website.

**What if I forget the password?**
Remove the `password_hash` line from `lib/config.php` via SFTP or FTPS. `/arrivals/` then shows the form again to create a new one.

**I locked myself out.**
After 10 wrong passwords Arrivals blocks that address for 15 minutes. Wait, or delete `data/auth.json` via SFTP or FTPS.

**My site has a Content-Security-Policy.**
`beacon.js` only needs `script-src 'self'` and `connect-src 'self'`, which most policies already allow.

**My site is behind Cloudflare.**
Then the server sees Cloudflare's addresses instead of your visitors', and the map shows Cloudflare locations. Arrivals Web does not read `CF-Connecting-IP` yet.

**How much data is stored?**
One line per request, deleted after 7 days. Error pages are recorded at most 60 times per IP and minute, so repeated requests from the same source produce fewer log entries. Monitor available disk space.

**Is the map public?**
No. `/arrivals/` asks for the password you set; `lib/` and `data/` are blocked for everyone.

Full guide, API and troubleshooting: [docs/web.md](docs/web.md)

## Editions

| Edition | For | Status |
|---|---|---|
| **Arrivals Web** | any PHP webhosting; lean and self-contained | available |
| **Arrivals Server** | your own server, for example in a homelab: one map for several Arrivals Web sites, syslog from firewalls or Pi-hole, local nginx/Apache logs, incoming and outgoing connections | planned |

## Development

```
ui/        shared interface for all editions (app.html, style.css, js/, brand/)
web/       PHP web edition
server/    server edition (planned)
docs/      guides, brand rules
scripts/   build-web.sh, build-demo.sh
```

- Plain PHP 8 and plain JavaScript; d3-geo for the map projection; no build tools
- `scripts/build-web.sh` builds `dist/arrivals/` and the release ZIP; `scripts/build-demo.sh` builds a demo with sample data
- Try it without a server: `scripts/build-demo.sh && php -S 127.0.0.1:8080 -t dist/demo`
- Security tests: `tests/run.sh` (needs only PHP 8); browser tests for the map: `tests/run-ui.sh` (needs Node.js 22 and Chrome); package check: `scripts/verify-package.sh dist/arrivals-web-<version>.zip`
- For maintainers, set `web/VERSION` and add matching notes under `docs/releases/web-v<version>.md`. A push of the notes to `main` prepares a GitHub release draft with the tested ZIP and its checksum. Review the draft and publish it manually.
- Local test of the web edition: [docs/web.md](docs/web.md#local-testing)
- Logo and colours: [docs/brand.md](docs/brand.md)

## License

MIT, see [LICENSE](LICENSE). Third-party parts and data: [THIRD_PARTY.md](THIRD_PARTY.md). IP geolocation by [DB-IP](https://db-ip.com).
