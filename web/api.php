<?php
// Data for the map. Requires the login from lib/config.php, or the read key for Arrivals Server.
//   GET  api.php                 → today's totals, the latest requests and a cursor
//   GET  api.php?cursor=…        → requests recorded since the cursor, 2,000 at a time ("more": ask again)
//   GET  api.php?summary         → stored days with requests per hour (replay overview)
//   GET  api.php?day=YYYY-MM-DD  → all requests of one day (replay)
//   GET  api.php?info            → edition, version and what this instance offers
//   GET  api.php?find&cc=DE / &path=/x → newest 500 requests of the last 24 hours from that country or for that path (map only)
//   POST api.php?action=geoip    → downloads the current DB-IP City Lite database   (map only)
//   POST api.php?action=hide-hint → hides a security hint for every browser          (map only)
// With the read key (header X-Arrivals-Key) only the GET requests work.

declare(strict_types=1);
require __DIR__ . '/lib/arrivals.php';

ar_security_headers();
$byKey = ar_read_key_auth();
if (!$byKey) {
    ar_require_auth();
}
header('Content-Type: application/json; charset=utf-8');

$action = (string) ($_GET['action'] ?? '');
if ($action !== '') {
    ar_require_map_action();
    if ($action === 'geoip') {
        echo json_encode(ar_update_geoip());
    } elseif ($action === 'hide-hint') {
        $body = json_decode((string) file_get_contents('php://input', false, null, 0, 8192), true);
        $ok = is_array($body) && is_string($body['text'] ?? null) && ar_hide_hint($body['text']);
        echo json_encode(['ok' => $ok]);
    } else {
        http_response_code(400);
        echo json_encode(['ok' => false, 'error' => 'Unknown action.']);
    }
    exit;
}

if (isset($_GET['info'])) {
    echo json_encode([
        'edition' => 'web',
        'version' => AR_VERSION,
        'access' => $byKey ? 'read-key' : 'login',
        'retentionDays' => (int) ar_config()['retention_days'],
        'storage' => ar_storage(),
        'capabilities' => ['arrivals' => true, 'departures' => false, 'replay' => true, 'catchUp' => true],
    ], JSON_UNESCAPED_SLASHES);
    exit;
}

$cfg = ar_config();
$today = date('Y-m-d');
$response = [
    'server' => ['name' => $cfg['server_name'], 'lat' => $cfg['server_lat'], 'lon' => $cfg['server_lon']],
    'geoip' => is_file(AR_GEOIP) ? ['ok' => true, 'ageDays' => intdiv(time() - filemtime(AR_GEOIP), 86400)] : ['ok' => false],
];

// Requests of the last 24 hours from one country or for one path, newest 500. Used by the map when a
// filter finds too little in the requests it has loaded. Not available with the read key.
if (isset($_GET['find'])) {
    if ($byKey) {
        http_response_code(403);
        exit(json_encode(['ok' => false, 'error' => 'Not available with the read key.']));
    }
    $cc = strtoupper((string) ($_GET['cc'] ?? ''));
    $path = (string) ($_GET['path'] ?? '');
    if (($cc === '' && $path === '') || ($cc !== '' && preg_match('/^[A-Z]{2}$/', $cc) !== 1) || strlen($path) > 2048) {
        http_response_code(400);
        exit(json_encode(['ok' => false, 'error' => 'Give a country code (cc) or a path.']));
    }
    $now = time();
    $since = $now - 86400;
    $found = [];
    $countries = [];
    foreach (ar_days_between($since, $now) as $day) {
        each_event($day, function (array $row) use ($since, $cc, $path, &$found, &$countries) {
            if ((int) ($row['t'] ?? 0) < $since * 1000 || ($path !== '' && ($row['p'] ?? '') !== $path)) {
                return;
            }
            if ($cc !== '') {
                $ip = (string) $row['ip'];
                $countries[$ip] ??= (ar_geolocate($ip)['cc'] ?? '');
                if ($countries[$ip] !== $cc) {
                    return;
                }
            }
            $found[] = $row;
            if (count($found) > 1000) {
                $found = array_slice($found, -500);
            }
        });
    }
    echo json_encode(['ok' => true, 'since' => $since * 1000, 'events' => array_map('ar_event', array_slice($found, -500))], JSON_UNESCAPED_SLASHES);
    exit;
}

if (isset($_GET['summary'])) {
    // Replay overview: every stored day with its start time and requests per hour
    $days = [];
    foreach (glob(AR_DATA . '/events-*.jsonl') ?: [] as $file) {
        if (!preg_match('/events-(\d{4}-\d{2}-\d{2})\.jsonl$/', $file, $d)) {
            continue;
        }
        $start = strtotime($d[1]) * 1000;
        $hours = array_fill(0, 25, 0);
        $fh = fopen($file, 'rb');
        while ($fh && ($line = fgets($fh)) !== false) {
            if (preg_match('/"t":\s*(\d+)/', $line, $t)) {
                $h = intdiv((int) $t[1] - $start, 3600000);
                if ($h >= 0 && $h < 25) {
                    $hours[$h]++;
                }
            }
        }
        if ($fh) {
            fclose($fh);
        }
        $days[] = ['date' => $d[1], 'start' => $start, 'hours' => $hours];
    }
    usort($days, fn ($a, $b) => $a['start'] <=> $b['start']);
    $response['days'] = $days;
    $response['now'] = (int) round(microtime(true) * 1000);
} elseif (preg_match('/^\d{4}-\d{2}-\d{2}$/', $_GET['day'] ?? '')) {
    // Replay data for one day, written out request by request so a busy day does not fill the memory.
    // Very busy days keep every other request and a sample of normal ones; each sampled request
    // carries a weight "w" so the totals stay right.
    $day = $_GET['day'];
    $normal = 0;
    $other = 0;
    each_event($day, function (array $row) use (&$normal, &$other) {
        $row['c'] === 'ok' ? $normal++ : $other++;
    });
    $limit = 15000;
    $step = $normal > 0 ? max(1, (int) ceil($normal / max(1000, $limit - $other))) : 1;
    $response['sampled'] = $step;
    $json = json_encode($response, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    echo substr($json, 0, -1), ',"events":[';
    $first = true;
    $i = 0;
    each_event($day, function (array $row) use ($step, $normal, &$first, &$i) {
        $weight = 1;
        // Requests recorded after the count above ($i >= $normal, only possible today) are sent one by one
        if ($row['c'] === 'ok' && $step > 1 && $i < $normal) {
            $left = $normal - $i;
            if ($i++ % $step !== 0) {
                return;
            }
            $weight = min($step, $left); // the last group may be smaller
        }
        $event = ar_event($row);
        if ($weight > 1) {
            $event['w'] = $weight;
        }
        echo $first ? '' : ',', json_encode($event, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
        $first = false;
    });
    echo ']}';
    exit;
} elseif (preg_match('/^(\d{4}-\d{2}-\d{2}):(\d+)$/', $_GET['cursor'] ?? '', $m)) {
    // Follow-up request: the requests after the cursor, oldest first, at most 2,000 per answer.
    // The new cursor says exactly how far this answer goes. It only moves on to the next stored day
    // when a day has been read to its end, so nothing is skipped, however old the cursor is.
    // "more": the limit was reached, ask again right away.
    $limit = 2000;
    [$day, $offset] = [$m[1], (int) $m[2]];
    $file = AR_DATA . "/events-$day.jsonl";
    if (is_file($file) && $offset > filesize($file)) {
        $offset = 0; // the day file was deleted and started again
    }
    $events = read_events($day, $offset, $limit, $end);
    if ($day < $today && count($events) < $limit) {
        foreach (stored_days($day, $today) as $day) {
            $events = array_merge($events, read_events($day, 0, $limit - count($events), $end));
            if (count($events) >= $limit) {
                break;
            }
        }
    }
    $response['events'] = array_map('ar_event', $events);
    $response['cursor'] = "$day:$end";
    $response['more'] = count($events) >= $limit;
} else {
    // First request of a map visit: move data after a data_dir change, delete expired days
    ar_migrate_data();
    ar_daily_cleanup();
    // First request: totals and top paths for today, the latest requests and the attack sources of the
    // last 24 hours. The files are read line by line; only the totals and the last requests are kept.
    $stats = ['total' => 0, 'byCategory' => [], 'byCountry' => [], 'since' => strtotime('today') * 1000];
    $paths = ['requested' => [], 'suspicious' => []];
    $recent = [];
    $attacks = [];
    $from = (int) round(microtime(true) * 1000) - 86400000;
    $collect = function (array $row) use (&$attacks, $from) {
        if (($row['t'] ?? 0) >= $from && ar_hostile($row)) {
            $attacks[] = [$row['t'], ar_geolocate($row['ip'])['cc'] ?? ''];
        }
    };
    foreach (ar_days_between(intdiv($from, 1000), time()) as $day) {
        if ($day < $today) {
            each_event($day, $collect);
        }
    }
    $end = each_event($today, function (array $row) use (&$stats, &$paths, &$recent, $collect) {
        $stats['total']++;
        ar_count_path($paths[ar_hostile($row) ? 'suspicious' : 'requested'], (string) ($row['p'] ?? ''));
        $stats['byCategory'][$row['c']] = ($stats['byCategory'][$row['c']] ?? 0) + 1;
        $cc = ar_geolocate($row['ip'])['cc'] ?? '';
        if ($cc !== '') {
            $stats['byCountry'][$cc] = ($stats['byCountry'][$cc] ?? 0) + 1;
        }
        $recent[] = $row;
        if (count($recent) > 2000) {
            $recent = array_slice($recent, -1000);
        }
        $collect($row);
    });
    $response['stats'] = $stats;
    $response['paths'] = array_map('ar_top_paths', $paths);
    $response['storage'] = ar_storage();
    // The latest 1,000 requests, so the log can be searched and filtered right away
    $response['events'] = array_map('ar_event', array_slice($recent, -1000));
    $response['attacks'] = array_slice($attacks, -50000);
    // Password still in plain text in config.php: offer the hashed line to paste instead
    if (!$byKey) {
        // Only for the map's owner, not for Arrivals Server
        $response['passwordHashLine'] = ar_password_hash_line();
        $response['securityHints'] = ar_security_hints();
    }
    $response['cursor'] = "$today:$end";
}

echo json_encode($response, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);

/**
 * Calls $fn for each complete line of a day file, starting at a byte offset, without loading the
 * whole file. Returns the byte offset after the last complete line read.
 */
function each_event(string $day, callable $fn, int $offset = 0, int $limit = PHP_INT_MAX): int
{
    $file = AR_DATA . "/events-$day.jsonl";
    $end = $offset;
    if (!is_file($file) || ($fh = fopen($file, 'rb')) === false) {
        return $end;
    }
    fseek($fh, $offset);
    $n = 0;
    while ($n < $limit && ($line = fgets($fh)) !== false) {
        if (substr($line, -1) !== "\n") {
            break; // line still being written
        }
        $end += strlen($line);
        $row = json_decode($line, true);
        if (is_array($row) && isset($row['ip'], $row['c'])) {
            $fn($row);
            $n++;
        }
    }
    fclose($fh);
    return $end;
}

/** Reads up to $limit complete lines of a day file starting at a byte offset. $end receives the new offset. */
function read_events(string $day, int $offset, int $limit, ?int &$end = null): array
{
    $rows = [];
    $end = each_event($day, function (array $row) use (&$rows) { $rows[] = $row; }, $offset, $limit);
    return $rows;
}

/** Days with stored requests after $day, oldest first, always ending with $today. */
function stored_days(string $day, string $today): array
{
    $days = [$today];
    foreach (glob(AR_DATA . '/events-*.jsonl') ?: [] as $file) {
        $d = substr(basename($file, '.jsonl'), 7);
        if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $d) === 1 && $d > $day && $d < $today) {
            $days[] = $d;
        }
    }
    sort($days);
    return $days;
}

/** Downloads DB-IP City Lite (CC BY 4.0) and replaces data/geoip.mmdb. Returns the reason on failure. */
function ar_update_geoip(?array $sources = null): array
{
    @set_time_limit(300);
    $sources ??= [
        'https://download.db-ip.com/free/dbip-city-lite-' . date('Y-m') . '.mmdb.gz',
        'https://download.db-ip.com/free/dbip-city-lite-' . date('Y-m', strtotime('first day of last month')) . '.mmdb.gz',
        'https://cdn.jsdelivr.net/npm/dbip-city-lite/dbip-city-lite.mmdb.gz',
    ];
    $gz = AR_DATA . '/geoip.download.gz';
    $tmp = AR_DATA . '/geoip.download';
    if (!is_writable(AR_DATA)) {
        return ['ok' => false, 'error' => 'The data folder (' . basename(AR_DATA) . ') is not writable for PHP.'];
    }
    $errors = [];
    foreach ($sources as $url) {
        $error = download($url, $gz);
        if ($error === null) {
            $error = gunzip($gz, $tmp);
        }
        @unlink($gz);
        if ($error === null) {
            try {
                require_once __DIR__ . '/lib/MaxMind/Db/Reader/Decoder.php';
                require_once __DIR__ . '/lib/MaxMind/Db/Reader/InvalidDatabaseException.php';
                require_once __DIR__ . '/lib/MaxMind/Db/Reader/Metadata.php';
                require_once __DIR__ . '/lib/MaxMind/Db/Reader/Util.php';
                require_once __DIR__ . '/lib/MaxMind/Db/Reader.php';
                (new MaxMind\Db\Reader($tmp))->close();
                rename($tmp, AR_GEOIP);
                return ['ok' => true, 'source' => $url];
            } catch (Throwable $e) {
                $error = 'not a valid database';
            }
        }
        @unlink($tmp);
        $errors[] = parse_url($url, PHP_URL_HOST) . ': ' . $error;
    }
    return ['ok' => false, 'error' => implode('; ', $errors)];
}

/** Saves a URL to a file. Uses curl if available, else PHP streams. Returns null or an error text. */
function download(string $url, string $target): ?string
{
    if (function_exists('curl_init')) {
        $fh = fopen($target, 'wb');
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_FILE => $fh,
            CURLOPT_FOLLOWLOCATION => true,
            CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,       // HTTPS only, also after redirects
            CURLOPT_REDIR_PROTOCOLS => CURLPROTO_HTTPS,
            CURLOPT_MAXREDIRS => 5,
            CURLOPT_FAILONERROR => true,
            CURLOPT_CONNECTTIMEOUT => 15,
            CURLOPT_TIMEOUT => 240,
            CURLOPT_USERAGENT => 'Arrivals (+https://db-ip.com)',
        ]);
        $ok = curl_exec($ch);
        $error = $ok ? null : (curl_error($ch) ?: 'HTTP ' . curl_getinfo($ch, CURLINFO_RESPONSE_CODE));
        curl_close($ch);
        fclose($fh);
        return $error;
    }
    if (!ini_get('allow_url_fopen')) {
        return 'neither curl nor allow_url_fopen is available';
    }
    $context = stream_context_create(['http' => ['user_agent' => 'Arrivals', 'timeout' => 30, 'follow_location' => 1]]);
    $in = @fopen($url, 'rb', false, $context);
    if (!$in) {
        return trim(error_get_last()['message'] ?? 'connection failed');
    }
    $out = fopen($target, 'wb');
    stream_copy_to_stream($in, $out);
    fclose($in);
    fclose($out);
    return null;
}

function gunzip(string $source, string $target): ?string
{
    $in = @gzopen($source, 'rb');
    if (!$in) {
        return 'downloaded file is not gzip';
    }
    $out = fopen($target, 'wb');
    while (!gzeof($in)) {
        fwrite($out, gzread($in, 1 << 20));
    }
    gzclose($in);
    fclose($out);
    return filesize($target) > 1000000 ? null : 'downloaded file is too small';
}

/** Counts one path. A day with many different paths (scanners) is capped: one-off paths are dropped first. */
function ar_count_path(array &$counts, string $path): void
{
    if ($path === '') {
        return;
    }
    $counts[$path] = ($counts[$path] ?? 0) + 1;
    if (count($counts) > 20000) {
        $counts = array_filter($counts, fn ($n) => $n > 1);
    }
}

/** The 100 most requested paths as [path, count] pairs. */
function ar_top_paths(array $counts): array
{
    arsort($counts);
    $top = [];
    foreach (array_slice($counts, 0, 100, true) as $path => $n) {
        $top[] = [(string) $path, $n];
    }
    return $top;
}

/** Space used in the data folder: stored days and the location database. */
function ar_storage(): array
{
    $events = 0;
    $days = 0;
    foreach (glob(AR_DATA . '/events-*.jsonl') ?: [] as $file) {
        $events += (int) @filesize($file);
        $days++;
    }
    $geoip = is_file(AR_GEOIP) ? (int) filesize(AR_GEOIP) : 0;
    return ['events' => $events, 'days' => $days, 'geoip' => $geoip, 'total' => $events + $geoip];
}
