## Arrivals Web 1.14.0

A closer look at the map: zoom in up to 15×, and put your server in the middle with one click.

### What's new

- **Zoom up to 15×** (before 5×). A finer map keeps the coasts sharp. It is about 1 MB and is loaded only when somebody zooms in, so the page opens as fast as before.
- **`⌖` puts your server in the middle** and keeps the zoom. A second click shows the whole world.
- **Check your setup from outside:** `scripts/check-site.sh` in the source code tests login, blocked folders, HTTPS and security headers of your own website with 5 slow requests.

### What's fixed

- The map keeps its position when you switch to the kiosk view and back, or resize the window. Before, a zoomed-in map moved away.
- In the kiosk view, the floating log no longer covers the legend.
- If `lib/config.example.php` was renamed instead of copied, the map's page now says so. Before, there was only error 500.
- Drop-down lists have the same arrow in every browser.
- After a replay or a longer break, older requests no longer appear late on the map.
- The page for the read key says more clearly which part belongs on Arrivals Server and which on the website.

[Try the demo with sample data](https://arrivals-livemap.netlify.app/) · [Installation guide](https://github.com/security0ps/arrivals/blob/web-v1.14.0/docs/web.md) · [Changelog](https://github.com/security0ps/arrivals/blob/web-v1.14.0/CHANGELOG.md)

### Install or update

Download **arrivals-web-1.14.0.zip** and its **.sha256** file under Assets. To verify the download on macOS, run the following command in the download folder.

```sh
shasum -a 256 -c arrivals-web-1.14.0.zip.sha256
```

For an upgrade, back up and preserve `lib/config.php` and your stored data. Upload the updated files via SFTP or FTPS and merge them into the existing folder, including all three `.htaccess` files. Do not delete files that are missing from the ZIP. Keep `dev_mode` off in production. No settings change.

The map shows requests captured by the configured error pages and optional page-view script. Locations are approximate: they are estimated from the IP address, also when zoomed in. A suspicious path alone does not establish an attack.
