**Arrivals Web 1.12.0** is a self-hosted traffic map for PHP websites. Watch reported page views and HTTP errors reach your server, then replay up to seven days of recorded activity.

[Try the demo with simulated traffic](https://arrivals-livemap.netlify.app/) · [Installation guide](https://github.com/security0ps/arrivals/blob/web-v1.12.0/docs/web.md) · [Changelog](https://github.com/security0ps/arrivals/blob/web-v1.12.0/CHANGELOG.md)

This package replaces the earlier 1.12.0 download and includes the project and third-party license notices. If you already downloaded 1.12.0, use the ZIP and checksum from this release together. The application code is unchanged.

### Install

1. Download **`arrivals-web-1.12.0.zip`** and its **`.sha256`** checksum under Assets. The automatic source archives are for development.
2. Use PHP 8 on Apache with HTTPS, working `.htaccess` rules and a writable data directory. Allow about 130 MB for the optional local location database, plus space for logs.
3. Unzip the package, copy `arrivals/lib/config.example.php` to `arrivals/lib/config.php` and set your server location. Upload the entire `arrivals/` folder via SFTP or FTPS, including hidden files.
4. Open `https://your-domain.example/arrivals/` and follow the password setup. Confirm that your hosting configuration protects the data and settings before enabling collection. Follow the guide to connect error pages and the optional page-view script.

To check the ZIP on macOS, run this in the folder containing both files.

```sh
shasum -a 256 -c arrivals-web-1.12.0.zip.sha256
```

### Included

- Dashboard and kiosk views, an interactive world map and a replay timeline.
- Shortened IP addresses, query-value removal and local IP geolocation using DB-IP Lite.
- Optional read-only API access. Arrivals Server is planned as a separate edition.

### Upgrading from a development build

Back up `lib/config.php` and your data directory first. Merge the new files into your installation, keeping local settings and history. Include all three `.htaccess` files. Keep `dev_mode` off in production.

Version 1.12.0 enforces HTTPS by default even on loopback. Local HTTP testing requires explicit development mode and a loopback client. Administrative actions check the origin including scheme and port. If the login counters cannot be read or saved, access returns HTTP 503 until storage is restored.

### Coverage and limits

The default error-page setup captures 403, 404 and 410 responses. Regular page views require the optional JavaScript beacon. Traffic that reaches neither source is absent. Locations are approximate and suspicious activity labels are heuristic. Review your privacy notice and retention settings before enabling collection.
