<?php
// Arrivals settings. Copy this file to config.php and set the password there.
// config.php is not part of the download, so an update never overwrites it.
return [
    // Login for the map (HTTP Basic Auth). The map stays locked until a password hash is set.
    // Open /arrivals/ in the browser: while locked it creates this line for you from a password you choose.
    // (Installations from before 1.11 may still have a plain 'password' => '…' line; it keeps working,
    // and the map offers the hashed line to replace it.)
    'user'          => 'admin',
    'password_hash' => '',

    // Read key for Arrivals Server (optional): lets your central Arrivals Server fetch the data
    // read-only, without the password. Create one on the map: /arrivals/?read-key
    // Only the key's SHA-256 goes here; empty = no access with a key.
    'read_key_hash' => '',

    // After this many wrong passwords (or read keys) within 15 minutes, the client is blocked for 15 minutes
    'max_login_failures' => 10,

    // Redirect the map to HTTPS so the password never travels unencrypted (local tests are exempt)
    'require_https' => true,

    // Only for testing on your own computer (php -S): allows plain HTTP for requests from 127.0.0.1 / ::1.
    // Never enable on a real server: behind some hosts' proxies every request looks like it came from 127.0.0.1.
    'dev_mode' => false,

    // Only behind a reverse proxy you run yourself (for example Cloudflare Tunnel, nginx in front):
    // trust its X-Forwarded-Proto header. Leave false on normal webhosting, where anyone could send it.
    'trust_proxy_https' => false,

    // HSTS sent by Arrivals itself, in seconds (31536000 = one year). It applies to the whole domain,
    // so it is off by default; setting it for the whole site at the host is better (see docs/web.md).
    'hsts_max_age' => 0,

    // Folder for recorded requests and the location database. Empty: arrivals/data (protected by its
    // .htaccess). If your host allows it, a folder outside the web root is even safer, for example
    // '/usr/home/example/arrivals-data'. It must exist and be writable for PHP.
    'data_dir' => '',

    // Label and position of the target on the map
    'server_name' => 'my website',
    'server_lat'  => 49.45,   // Nuremberg, Germany – adjust to your hoster's location
    'server_lon'  => 11.08,

    // Days to keep recorded requests (data/events-YYYY-MM-DD.jsonl), today included.
    // Older days are deleted on the first request of each day; with cron also: php lib/cleanup.php
    'retention_days' => 7,

    // Page views accepted per anonymized client IP and minute (protects against flooding)
    'max_hits_per_minute' => 30,

    // Error pages (scanner requests) recorded per anonymized client IP and minute; the rest is not stored
    'max_errors_per_minute' => 60,

    // Error pages shown to visitors when hit.php handles an error (path below the web root).
    // Statuses without an entry get a short plain-text page.
    'error_pages' => [
        404 => '/404.html',
    ],
];
