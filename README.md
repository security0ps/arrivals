<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg">
    <img src="docs/logo-light.svg" alt="Arrivals" height="40">
  </picture>
</h1>

A live map of the requests that reach your website. Every request travels as an arc from where it came from to your server, coloured by what happened to it: normal page views, client errors, attacks, blocked requests and server errors. Scanners probing for `/.env` or `/wp-login.php` show up within seconds.

![Arrivals dashboard](docs/screenshot.png)

A demo with sample data runs in any browser: `scripts/build-demo.sh`, or on GitHub Pages once it is enabled for this repository.

## Editions

| Edition | Runs on | Reads | Status |
|---|---|---|---|
| **Arrivals Web** | any PHP webhosting, no SSH or Node.js needed | error pages and an optional page-view beacon | 1.9, in use |
| **Arrivals Server** | your own server or VM | nginx or Apache access logs | planned, see [`server/`](server/) |
| **Arrivals Network** | internal server | FortiGate / FortiAnalyzer logs via syslog | idea, see [`network/`](network/) |

All editions share the same interface in [`ui/`](ui/).

## Features

- Live map with zoom (mouse wheel, double-click, two fingers on touch screens)
- Dashboard view (map, log and figures on one screen) and kiosk view for a wall monitor
- Replay of up to 7 days at 2× to 10080× speed, with an hourly timeline to jump to any point
- Attack sources for the last 15 minutes, hour or 24 hours
- Attacks and blocked requests drawn heavier, with a ring where they hit
- Works with a strict Content-Security-Policy (`script-src 'self'; style-src 'self'`)

## Privacy

- IP addresses are shortened before they are stored (IPv4 `203.0.113.0`, IPv6 /48)
- Parameter values in addresses are dropped (`/index.php?id=…`); they can carry tokens or e-mail addresses
- Recorded requests are deleted after 7 days
- No cookies, nothing is sent to third parties. The location database (DB-IP City Lite) is stored on your server

If you count page views with `beacon.js`, mention it in your privacy policy.

## Arrivals Web: quick start

1. Download `arrivals-web-<version>.zip` from [Releases](../../releases) and unpack it.
2. Copy `arrivals/lib/config.example.php` to `arrivals/lib/config.php` and set a password.
3. Upload the `arrivals` folder to the root of your website, including the hidden `.htaccess` files.
4. Open `https://<your-domain>/arrivals/`, sign in and click **Download location database**.
5. Point your error pages to Arrivals in the site's `.htaccess`:

   ```apache
   ErrorDocument 403 /arrivals/hit.php
   ErrorDocument 404 /arrivals/hit.php
   ErrorDocument 410 /arrivals/hit.php
   ```

Full guide, updates and troubleshooting: [docs/web.md](docs/web.md)

## Development

```
ui/        shared interface: app.html, style.css, js/, vendor/
web/       PHP web edition (copied together with ui/ into one folder by the build)
server/    nginx/Apache edition (planned)
network/   syslog edition (planned)
docs/      guides
scripts/   build-web.sh, build-demo.sh
```

- No build tools or packages needed: plain PHP 8, plain JavaScript, d3-geo for the map projection
- `scripts/build-web.sh` creates `dist/arrivals/` and the release ZIP, `scripts/build-demo.sh` creates `dist/demo/`
- Run the demo locally: `scripts/build-demo.sh && php -S 127.0.0.1:8080 -t dist/demo`
- Releases: push a tag `web-v1.9.0` and GitHub Actions attaches the ZIP to a new release
- Testing the web edition locally: see [docs/web.md](docs/web.md#local-testing)

## Branding

Logo, icons and colours for all editions live in [`ui/brand/`](ui/brand/); usage rules in [docs/brand.md](docs/brand.md).

## License

MIT, see [LICENSE](LICENSE). Third-party parts and data: [THIRD_PARTY.md](THIRD_PARTY.md).
