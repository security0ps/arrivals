## Arrivals Web 1.13.1

A fix for the Traffic Explorer: country and path filters now include the last 24 hours.

### What's fixed

- Selecting a country under "Attack sources" could show an empty log, although the list counted requests from that country. The list covers 24 hours, while the browser only holds the latest requests of today. A country or path filter now loads the newest 500 matching requests of the last 24 hours from your server and adds them to the log. The log shows the weekday for requests from before today.
- An active filter keeps these requests after a replay, after a break in a background tab and at midnight. A replay's log no longer picks up live requests from a search that was still loading.
- Fetching data with an old cursor no longer skips requests, however long the last fetch was ago. This prepares for Arrivals Server; the map itself was not affected.
- The last 24 hours are complete when the clocks change.
- The replay of very busy days shows the exact number of requests; it could be a few too high before.
- The rate-limit test no longer fails when it runs across a minute change. The limit itself is unchanged.

[Try the demo with sample data](https://arrivals-livemap.netlify.app/) · [Installation guide](https://github.com/security0ps/arrivals/blob/web-v1.13.1/docs/web.md) · [Changelog](https://github.com/security0ps/arrivals/blob/web-v1.13.1/CHANGELOG.md)

### Install or update

Download **arrivals-web-1.13.1.zip** and its **.sha256** file under Assets. To verify the download on macOS, run the following command in the download folder.

```sh
shasum -a 256 -c arrivals-web-1.13.1.zip.sha256
```

For an upgrade, back up and preserve `lib/config.php` and your stored data. Upload the updated files via SFTP or FTPS and merge them into the existing folder, including all three `.htaccess` files. Keep `dev_mode` off in production.

The map shows requests captured by the configured error pages and optional page-view script. Locations are approximate. A suspicious path alone does not establish an attack.
