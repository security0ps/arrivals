## Arrivals Web 1.13.0 · Traffic Explorer

Select a country on the map, narrow the log to one path and drag across the timeline to replay the period you want to inspect.

### What's new

- Combine country, path and status filters. Clear them together to return to the full view.
- Search up to 2,000 recent requests in the browser by path, IP, place, country, method or status. The initial load includes up to 1,000 requests.
- Switch between the most requested and most suspicious paths for today or the replay period.
- Check disk usage in the sidebar or through `api.php?info`.

[Try the demo with sample data](https://arrivals-livemap.netlify.app/) · [Installation guide](https://github.com/security0ps/arrivals/blob/web-v1.13.0/docs/web.md) · [Changelog](https://github.com/security0ps/arrivals/blob/web-v1.13.0/CHANGELOG.md)

### Install or update

Download **arrivals-web-1.13.0.zip** and its **.sha256** file under Assets. To verify the download on macOS, run the following command in the download folder.

```sh
shasum -a 256 -c arrivals-web-1.13.0.zip.sha256
```

Use PHP 8 on Apache with HTTPS, working `.htaccess` rules and a writable data directory. For a fresh install, copy `arrivals/lib/config.example.php` to `arrivals/lib/config.php`, set the server location and follow the installation guide for password setup and traffic collection.

For an upgrade, back up and preserve `lib/config.php` and your stored data. Upload the updated files via SFTP or FTPS, including all three `.htaccess` files. Keep `dev_mode` off in production.

The map shows requests captured by the configured error pages and optional page-view script. Locations are approximate. A suspicious path alone does not establish an attack.
