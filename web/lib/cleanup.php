<?php
// Deletes recorded days older than retention_days. Arrivals already does this on the first request of
// each day; on hosts with cron you can also run it daily, e.g.  php /path/to/arrivals/lib/cleanup.php
// Not reachable from the web (lib/ is blocked, and it refuses to run outside the command line).
declare(strict_types=1);
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
require __DIR__ . '/arrivals.php';
echo 'Deleted ' . ar_cleanup() . " day file(s) from " . AR_DATA . "\n";
