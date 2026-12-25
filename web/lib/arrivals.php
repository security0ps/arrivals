<?php
// Arrivals (web edition): shared functions for hit.php, api.php and index.php.

declare(strict_types=1);

// Errors go to the server's error log, never to visitors: messages can reveal paths and settings
ini_set('display_errors', '0');
ini_set('log_errors', '1');

// Set by scripts/build-web.sh; reported to Arrivals Server through api.php?info
const AR_VERSION = '@VERSION@';

// Where recorded requests, the location database and the login counters are kept.
// Default arrivals/data (blocked by its .htaccess); 'data_dir' in config.php can move it outside the web root.
define('AR_DATA', rtrim((string) (ar_config()['data_dir'] ?: __DIR__ . '/../data'), '/'));
define('AR_GEOIP', AR_DATA . '/geoip.mmdb');

/**
 * Settings: config.example.php holds the defaults, config.php (created by the user, never shipped)
 * overrides them. New settings in an update therefore work without touching config.php.
 */
function ar_config(): array
{
    static $config = null;
    if ($config === null) {
        if (!is_file(__DIR__ . '/config.example.php')) {
            ar_missing_defaults();
        }
        $config = require __DIR__ . '/config.example.php';
        if (is_file(__DIR__ . '/config.php')) {
            $config = array_merge($config, require __DIR__ . '/config.php');
        }
    }
    return $config;
}

/**
 * config.example.php is gone, usually renamed to config.php instead of copied. Says so on the map's
 * page instead of a bare error 500. Runs before anything else is set up, so it uses nothing from here.
 */
function ar_missing_defaults(): never
{
    $script = basename((string) ($_SERVER['SCRIPT_NAME'] ?? ''));
    $status = (int) ($_SERVER['REDIRECT_STATUS'] ?? 0);
    error_log('Arrivals: lib/config.example.php is missing. Copy it from the download; it holds the default settings.');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    if ($script === 'hit.php' || $status >= 400) {
        // Visitors of the website: an error page keeps its status and says nothing about Arrivals
        http_response_code($status >= 400 ? $status : 204);
        header('Content-Type: text/plain; charset=utf-8');
        exit($status >= 400 ? "Error $status\n" : '');
    }
    http_response_code(503);
    if ($script !== 'index.php') {
        header('Content-Type: text/plain; charset=utf-8');
        exit("Arrivals: the file lib/config.example.php is missing.\n");
    }
    header("Content-Security-Policy: default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    header('Content-Type: text/html; charset=utf-8');
    exit('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
        . '<title>Arrivals – file missing</title><link rel="icon" href="brand/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="style.css"></head>'
        . '<body class="setup"><main class="setup-card"><img src="brand/arrivals.svg" alt="Arrivals" width="103" height="24">'
        . '<h1>A file is missing</h1><p><code>lib/config.example.php</code> is not there. Arrivals needs it at all times: it holds the default settings, and <code>config.php</code> only what you change.</p>'
        . '<p>Upload <code>lib/config.example.php</code> from the download again and reload this page. Leave your <code>config.php</code> as it is.</p>'
        . '<p class="muted">This happens when the file was renamed to <code>config.php</code>. Copy it instead, so both exist.</p></main></body></html>');
}

// ------------------------------------------------------------------ Recording

/** Drops the last part of the address before anything is stored. */
function ar_anonymize(string $ip): string
{
    if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) {
        return preg_replace('/\.\d+$/', '.0', $ip);
    }
    $bin = @inet_pton($ip);
    if ($bin === false || strlen($bin) !== 16) {
        return '';
    }
    return inet_ntop(substr($bin, 0, 6) . str_repeat("\0", 10)); // keep /48
}

/** True for typical scanner and attack requests: known probe paths, injection patterns, scanner tools. */
function ar_suspicious(string $path, string $ua = ''): bool
{
    static $paths = '~wp-login|xmlrpc\.php|wp-admin|wp-content|wp-includes|\.env\b|\.git/|\.aws/|phpmyadmin|cgi-bin|'
        . 'eval-stdin|phpunit|\.\./|%2e%2e|/etc/passwd|union(\s|%20|\+)+select|%27|<script|%3cscript|jndi:|\$\{|'
        . 'boaform|hnap1|actuator|shell\.php|owa/auth|solr/admin|setup\.cgi|\.php\d?$~i';
    return preg_match($paths, $path) === 1 || ($ua !== '' && preg_match('~sqlmap|nikto|nmap|masscan|zgrab|nuclei~i', $ua) === 1);
}

function ar_classify(int $status, string $path, string $ua): string
{
    if (in_array($status, [401, 403, 410, 429], true)) {
        return 'blocked';
    }
    if ($status >= 500) {
        return 'error';
    }
    if ($status < 400) {
        return 'ok'; // page views reported by beacon.js
    }
    return ar_suspicious($path, $ua) ? 'attack' : 'client';
}

/**
 * Removes parameter values before a path is stored: links can carry tokens or e-mail addresses.
 * The names stay, e.g. "/index.php?id=…&q=…", so the log still shows what was tried.
 */
function ar_strip_query(string $path): string
{
    $pos = strpos($path, '?');
    if ($pos === false) {
        return ar_redact_path($path);
    }
    $names = [];
    foreach (explode('&', substr($path, $pos + 1)) as $pair) {
        $name = substr(explode('=', $pair, 2)[0], 0, 30);
        if ($name !== '' && count($names) < 5) {
            $names[] = $name . '=…';
        }
    }
    return ar_redact_path(substr($path, 0, $pos)) . ($names ? '?' . implode('&', $names) : '');
}

/**
 * Replaces path segments that look like personal or secret identifiers, for example
 * /reset/9f86d081884c7d65… → /reset/{token}, /unsubscribe/anna@example.com → /unsubscribe/{email}.
 * Ordinary words, slugs, years and short numbers stay, so the log still shows which page it was.
 * Attack detection runs before this, on the full address.
 */
function ar_redact_path(string $path): string
{
    $parts = explode('/', $path);
    foreach ($parts as $i => $part) {
        $seg = rawurldecode($part);
        if ($seg === '') {
            continue;
        }
        $mark = match (true) {
            str_contains($seg, '@') && preg_match('/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i', $seg) === 1 => '{email}',
            preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', $seg) === 1 => '{uuid}',
            preg_match('/^[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}$/', $seg) === 1 => '{token}', // JWT
            preg_match('/^[0-9a-f]{16,}$/i', $seg) === 1 => '{token}',                                      // hex keys
            preg_match('/^\d{7,}$/', $seg) === 1 => '{id}',                                                 // long numbers
            strlen($seg) >= 20 && preg_match('/^[A-Za-z0-9_-]+$/', $seg) === 1
                && preg_match('/\d/', $seg) === 1 && preg_match('/[A-Za-z]/', $seg) === 1
                && preg_match('/[A-Z]/', $seg) === 1 && preg_match('/[a-z]/', $seg) === 1 => '{token}',  // random keys
            default => null,
        };
        if ($mark !== null) {
            $parts[$i] = $mark;
        }
    }
    return implode('/', $parts);
}

function ar_record(string $method, string $path, int $status, string $ua): void
{
    $ip = ar_anonymize($_SERVER['REMOTE_ADDR'] ?? '');
    if ($ip === '') {
        return;
    }
    // Classified with the full address, stored without parameter values
    $category = ar_classify($status, $path, $ua);
    $row = [
        't' => (int) round(microtime(true) * 1000),
        'ip' => $ip,
        'm' => substr(strtoupper($method), 0, 10),
        'p' => substr(ar_strip_query($path), 0, 300),
        's' => $status,
        'c' => $category,
    ];
    if ($status >= 400 && ar_suspicious($path, $ua)) {
        $row['x'] = 1; // looks like an attack, whatever the answer was
    }
    $line = json_encode($row, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
    @file_put_contents(AR_DATA . '/events-' . date('Y-m-d') . '.jsonl', $line . "\n", FILE_APPEND | LOCK_EX);

    ar_daily_cleanup();
}

/** True for requests that count as attack sources: suspicious requests, answered or blocked. */
function ar_hostile(array $row): bool
{
    $c = $row['c'] ?? '';
    if ($c === 'attack' || !empty($row['x'])) {
        return true;
    }
    // Rows written before version 1.9 have no "x": decide from the stored path
    return $c === 'blocked' && !isset($row['x']) && ar_suspicious((string) ($row['p'] ?? ''));
}

/**
 * Deletes day files older than 'retention_days', judged by the date in the file name, and leftovers
 * of interrupted downloads. Runs on the first recorded request or map visit of each day, so the
 * limit holds on quiet sites too; hosts with cron can also run lib/cleanup.php once a day.
 */
function ar_cleanup(): int
{
    $keep = max(1, (int) ar_config()['retention_days']);
    $oldest = date('Y-m-d', strtotime('today -' . ($keep - 1) . ' days'));
    $deleted = 0;
    foreach (glob(AR_DATA . '/events-*.jsonl') ?: [] as $file) {
        if (preg_match('/events-(\d{4}-\d{2}-\d{2})\.jsonl$/', $file, $m) && $m[1] < $oldest && @unlink($file)) {
            $deleted++;
        }
    }
    foreach (glob(AR_DATA . '/geoip.download*') ?: [] as $file) {
        if (filemtime($file) < time() - 3600) {
            @unlink($file);
        }
    }
    return $deleted;
}

/** Runs ar_cleanup() at most once per calendar day. */
function ar_daily_cleanup(): void
{
    $stamp = AR_DATA . '/cleanup.stamp';
    $today = date('Y-m-d');
    if (@file_get_contents($stamp) === $today) {
        return;
    }
    $fh = @fopen($stamp, 'c+');
    if (!$fh || !flock($fh, LOCK_EX | LOCK_NB)) {
        return; // another request is cleaning up right now
    }
    if (stream_get_contents($fh) !== $today) {
        ar_cleanup();
        ftruncate($fh, 0);
        rewind($fh);
        fwrite($fh, $today);
    }
    flock($fh, LOCK_UN);
    fclose($fh);
}

/** Simple per-minute limit for page views, keyed by the anonymized IP. */
/** Per-minute limit per anonymized client IP. $kind 'hit' for page views, 'error' for error pages. */
function ar_rate_ok(string $kind = 'hit', ?int $now = null): bool
{
    $key = $kind . ':' . ar_anonymize($_SERVER['REMOTE_ADDR'] ?? '');
    $fh = @fopen(AR_DATA . '/rate.json', 'c+');
    if (!$fh) {
        return true;
    }
    flock($fh, LOCK_EX);
    $minute = intdiv($now ?? time(), 60); // $now only for tests; requests always use the current time
    $data = json_decode(stream_get_contents($fh) ?: '', true);
    if (!is_array($data) || ($data['minute'] ?? 0) !== $minute) {
        $data = ['minute' => $minute, 'counts' => []];
    }
    $count = ($data['counts'][$key] ?? 0) + 1;
    $data['counts'][$key] = $count;
    ftruncate($fh, 0);
    rewind($fh);
    fwrite($fh, json_encode($data));
    flock($fh, LOCK_UN);
    fclose($fh);
    $cfg = ar_config();
    $limit = $kind === 'error' ? ($cfg['max_errors_per_minute'] ?? 60) : ($cfg['max_hits_per_minute'] ?? 30);
    return $count <= $limit;
}

// ------------------------------------------------------------------ Security

/**
 * Security headers for the map and its API. They are also in arrivals/.htaccess; sending them from PHP
 * makes them work on hosts without mod_headers too. The map needs nothing from other sites.
 */
function ar_security_headers(): void
{
    header("Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; "
        . "connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    header('X-Content-Type-Options: nosniff');
    header('X-Frame-Options: DENY');
    header('Referrer-Policy: no-referrer');
    header('Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    header('Cross-Origin-Opener-Policy: same-origin');
    header('Cross-Origin-Resource-Policy: same-origin');
    header('Cache-Control: no-store');
    // Optional HSTS from Arrivals itself. It applies to the whole domain, so it is off unless set;
    // better set it once for the whole site at the host (see docs/web.md).
    $hsts = (int) (ar_config()['hsts_max_age'] ?? 0);
    if ($hsts > 0 && ar_is_https()) {
        header('Strict-Transport-Security: max-age=' . $hsts);
    }
}

function ar_is_https(): bool
{
    if (!empty($_SERVER['HTTPS']) && strtolower((string) $_SERVER['HTTPS']) !== 'off') {
        return true;
    }
    if ((string) ($_SERVER['SERVER_PORT'] ?? '') === '443' || ($_SERVER['REQUEST_SCHEME'] ?? '') === 'https') {
        return true;
    }
    // X-Forwarded-Proto can be sent by anyone; it only counts behind a proxy you configured yourself
    return !empty(ar_config()['trust_proxy_https'])
        && strtolower((string) ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '')) === 'https';
}

/**
 * The login only travels over HTTPS. Plain HTTP is redirected before a password is sent.
 * Exception for testing on your own computer: 'dev_mode' => true, and only for requests from the
 * loopback address. The Host header is never taken as proof, since any client can send it.
 */
function ar_require_https(): void
{
    $host = (string) ($_SERVER['HTTP_HOST'] ?? '');
    $local = !empty(ar_config()['dev_mode'])
        && in_array($_SERVER['REMOTE_ADDR'] ?? '', ['127.0.0.1', '::1'], true);
    if (ar_is_https() || $local || !(ar_config()['require_https'] ?? true)) {
        return;
    }
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET' && preg_match('/^[a-z0-9.-]+(:\d+)?$/i', $host)) {
        header('Location: https://' . preg_replace('/:\d+$/', '', $host) . ($_SERVER['REQUEST_URI'] ?? '/'), true, 301);
    } else {
        http_response_code(403);
        header('Content-Type: text/plain; charset=utf-8');
        echo "Use HTTPS.\n";
    }
    exit;
}

/**
 * Failed logins per client: after 'max_login_failures' wrong passwords (or read keys) within 15 minutes
 * the client is blocked for 15 minutes. Clients are stored as a keyed hash, not as an address, and
 * forgotten after the window. $change: null to read, true for a failure, false to clear after a
 * successful login. Returns the seconds the client is still blocked (0 = not blocked).
 *
 * Fails closed: if the counters cannot be read or written (folder not writable, disk full, damaged
 * file), the login answers 503 instead of silently allowing unlimited guesses. The reason goes to the
 * server's error log only. A damaged auth.json is left as it is; deleting it resets the counters.
 */
function ar_login_guard(?bool $change = null): int
{
    $window = 900;
    $file = AR_DATA . '/auth.json';
    $lock = @fopen(AR_DATA . '/auth.lock', 'c');
    if (!$lock || !flock($lock, LOCK_EX)) {
        ar_storage_unavailable('cannot lock ' . basename(AR_DATA) . '/auth.lock');
    }
    try {
        if (!file_exists($file)) {
            $data = ['key' => bin2hex(random_bytes(16)), 'clients' => []]; // first use
        } else {
            $raw = @file_get_contents($file);
            $data = $raw === false ? null : json_decode($raw, true);
            if (!is_array($data) || !is_string($data['key'] ?? null) || !is_array($data['clients'] ?? null)) {
                ar_storage_unavailable(basename(AR_DATA) . '/auth.json is unreadable or damaged; delete it to reset the login counters');
            }
        }
        $now = time();
        $id = substr(hash_hmac('sha256', (string) ($_SERVER['REMOTE_ADDR'] ?? ''), $data['key']), 0, 24);
        $dirty = !file_exists($file);
        foreach ($data['clients'] as $k => $c) {
            if (!is_array($c) || max((int) ($c['since'] ?? 0) + $window, (int) ($c['until'] ?? 0)) < $now) {
                unset($data['clients'][$k]);
                $dirty = true;
            }
        }
        $c = $data['clients'][$id] ?? ['n' => 0, 'since' => $now, 'until' => 0];
        if ($change === true) {
            $c['n']++;
            if ($c['n'] >= (int) (ar_config()['max_login_failures'] ?? 10)) {
                $c['until'] = $now + $window;
            }
            $data['clients'][$id] = $c;
            $dirty = true;
        } elseif ($change === false && isset($data['clients'][$id])) {
            unset($data['clients'][$id]);
            $dirty = true;
        }
        if ($dirty && !ar_write_file($file, (string) json_encode($data))) {
            ar_storage_unavailable('cannot write ' . basename(AR_DATA) . '/auth.json');
        }
        return max(0, (int) $c['until'] - $now);
    } finally {
        flock($lock, LOCK_UN);
        fclose($lock);
    }
}

/**
 * Writes a file completely or not at all: into a temporary file first, then renamed over the old one,
 * so a failed write (disk full, no permission) keeps the previous version.
 */
function ar_write_file(string $file, string $content): bool
{
    $tmp = $file . '.tmp';
    $ok = @file_put_contents($tmp, $content) === strlen($content) && @rename($tmp, $file);
    if (!$ok) {
        @unlink($tmp);
    }
    return $ok;
}

/** Ends the request with a neutral 503 when the login counters are unavailable; details go to the server log. */
function ar_storage_unavailable(string $reason): void
{
    error_log('Arrivals: login refused, ' . $reason);
    http_response_code(503);
    header('Cache-Control: no-store');
    header('Retry-After: 300');
    if (isset($_SERVER['HTTP_X_ARRIVALS_KEY']) || basename((string) ($_SERVER['SCRIPT_NAME'] ?? '')) === 'api.php') {
        header('Content-Type: application/json; charset=utf-8');
        exit(json_encode(['ok' => false, 'error' => 'Temporarily unavailable.']));
    }
    header('Content-Type: text/plain; charset=utf-8');
    exit("Arrivals is temporarily unavailable. The site owner can find the reason in the server's error log.\n");
}

/**
 * The configured login secret: 'password_hash' (new installations, must be a hash) or the older
 * 'password' (plain text or hash, still accepted so existing installations keep working).
 * Returns ['value' => string, 'kind' => 'hash' | 'plain' | 'invalid' | 'none'].
 */
function ar_password_setting(): array
{
    $cfg = ar_config();
    $hash = (string) ($cfg['password_hash'] ?? '');
    if ($hash !== '') {
        return ['value' => $hash, 'kind' => ar_password_is_hash($hash) ? 'hash' : 'invalid'];
    }
    $legacy = (string) ($cfg['password'] ?? '');
    if ($legacy === '') {
        return ['value' => '', 'kind' => 'none'];
    }
    return ['value' => $legacy, 'kind' => ar_password_is_hash($legacy) ? 'hash' : 'plain'];
}

/** True if the configured password is a hash from password_hash(). */
function ar_password_is_hash(string $stored): bool
{
    return preg_match('/^\$(2[aby]|argon2id?)\$/', $stored) === 1;
}

/**
 * The line to paste into config.php when the password is still stored in plain text, or null.
 * Set during the login of this request.
 */
function ar_password_hash_line(?string $given = null): ?string
{
    static $line = null;
    if ($given !== null) {
        $line = "'password_hash' => '" . password_hash($given, PASSWORD_DEFAULT) . "',";
    }
    return $line;
}

/**
 * Hints for the map's security notice: things the owner can improve in config.php.
 */
function ar_security_hints(): array
{
    $hints = [];
    $root = realpath((string) ($_SERVER['DOCUMENT_ROOT'] ?? '')) ?: '';
    $data = realpath(AR_DATA) ?: AR_DATA;
    if ($root !== '' && str_starts_with($data . '/', rtrim($root, '/') . '/')) {
        $parent = dirname($root);
        $suggest = is_writable($parent) ? $parent . '/arrivals-data' : null;
        $hints[] = $suggest
            ? "Recorded data is inside the web root (protected only by .htaccess). Your host allows a folder outside it: set 'data_dir' => '" . $suggest . "', in lib/config.php and reload; the files move there by themselves."
            : 'Recorded data is inside the web root and protected by .htaccess. If your host offers a folder outside the web root, set data_dir in lib/config.php.';
    }
    $hidden = ar_settings()['hiddenHints'] ?? [];
    return array_values(array_filter($hints, fn ($h) => !in_array(hash('sha256', $h), $hidden, true)));
}

/** Small settings changed from the map (data/settings.json), e.g. hints hidden with "Don't show again". */
function ar_settings(?callable $change = null): array
{
    $file = AR_DATA . '/settings.json';
    if ($change === null) {
        $data = is_file($file) ? json_decode((string) @file_get_contents($file), true) : null;
        return is_array($data) ? $data : [];
    }
    $fh = @fopen($file, 'c+');
    if (!$fh) {
        return [];
    }
    flock($fh, LOCK_EX);
    $data = json_decode(stream_get_contents($fh) ?: '', true);
    $data = $change(is_array($data) ? $data : []);
    ftruncate($fh, 0);
    rewind($fh);
    fwrite($fh, json_encode($data));
    flock($fh, LOCK_UN);
    fclose($fh);
    return $data;
}

/** Hides a hint for every browser until its text changes. Only hints currently shown can be hidden. */
function ar_hide_hint(string $text): bool
{
    if (!in_array($text, ar_security_hints(), true)) {
        return false;
    }
    ar_settings(function (array $data) use ($text) {
        $list = $data['hiddenHints'] ?? [];
        $list[] = hash('sha256', $text);
        $data['hiddenHints'] = array_slice(array_values(array_unique($list)), -20);
        return $data;
    });
    return true;
}

/**
 * Protection against cross-site requests for actions that change something: the browser would send
 * the login along with a form or script on another site. Only the map's own request carries the
 * X-Arrivals header (another site would need the browser's permission for it), and Sec-Fetch-Site /
 * Origin must name this site. Ends the request with 403 otherwise.
 */
function ar_require_map_action(): void
{
    $site = $_SERVER['HTTP_SEC_FETCH_SITE'] ?? '';
    $origin = $_SERVER['HTTP_ORIGIN'] ?? null;
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST' || ($_SERVER['HTTP_X_ARRIVALS'] ?? '') !== 'action'
        || !in_array($site, ['', 'same-origin'], true) || ($origin !== null && !ar_is_own_origin((string) $origin))) {
        http_response_code(403);
        header('Content-Type: application/json; charset=utf-8');
        exit(json_encode(['ok' => false, 'error' => 'Request refused (not sent by the map).']));
    }
}

/** True if an Origin header names exactly this site: same scheme, host and port. */
function ar_is_own_origin(string $origin): bool
{
    $o = parse_url($origin);
    $self = parse_url((ar_is_https() ? 'https' : 'http') . '://' . ($_SERVER['HTTP_HOST'] ?? ''));
    if (!is_array($o) || !is_array($self) || !isset($o['scheme'], $o['host'], $self['host'])
        || isset($o['path']) && $o['path'] !== '' || isset($o['user']) || isset($o['query'])) {
        return false;
    }
    $port = fn (array $u) => $u['port'] ?? (strtolower($u['scheme']) === 'https' ? 443 : 80);
    return strtolower($o['scheme']) === strtolower($self['scheme'])
        && strtolower($o['host']) === strtolower($self['host'])
        && $port($o) === $port($self);
}

/**
 * After data_dir was changed: moves the files from the default folder into the new one, once.
 * Returns the number of files moved.
 */
function ar_migrate_data(): int
{
    $default = realpath(__DIR__ . '/../data');
    $target = realpath(AR_DATA);
    if (!$default || !$target || $default === $target || !is_writable($target)) {
        return 0;
    }
    $moved = 0;
    $files = array_merge(glob($default . '/events-*.jsonl') ?: [], array_filter(
        array_map(fn ($n) => $default . '/' . $n, ['geoip.mmdb', 'auth.json', 'rate.json', 'cleanup.stamp', 'settings.json', 'auth.lock']), 'file_exists'));
    foreach ($files as $file) {
        $dest = $target . '/' . basename($file);
        if (!file_exists($dest) && @rename($file, $dest)) {
            $moved++;
        }
    }
    return $moved;
}

// ------------------------------------------------------------------ Reading

function ar_geo_reader(): ?MaxMind\Db\Reader
{
    static $reader = false;
    if ($reader === false) {
        $reader = null;
        if (is_file(AR_GEOIP)) {
            require_once __DIR__ . '/MaxMind/Db/Reader/Decoder.php';
            require_once __DIR__ . '/MaxMind/Db/Reader/InvalidDatabaseException.php';
            require_once __DIR__ . '/MaxMind/Db/Reader/Metadata.php';
            require_once __DIR__ . '/MaxMind/Db/Reader/Util.php';
            require_once __DIR__ . '/MaxMind/Db/Reader.php';
            try {
                $reader = new MaxMind\Db\Reader(AR_GEOIP);
            } catch (Throwable $e) {
                $reader = null;
            }
        }
    }
    return $reader;
}

function ar_geolocate(string $ip): ?array
{
    static $cache = [];
    if (array_key_exists($ip, $cache)) {
        return $cache[$ip];
    }
    $result = null;
    $reader = ar_geo_reader();
    if ($reader) {
        try {
            $rec = $reader->get($ip);
        } catch (Throwable $e) {
            $rec = null;
        }
        // DB-IP Lite / MaxMind layout, or the flat layout of ip-location-db
        $lat = $rec['location']['latitude'] ?? $rec['latitude'] ?? null;
        $lon = $rec['location']['longitude'] ?? $rec['longitude'] ?? null;
        if ($lat !== null && $lon !== null) {
            $result = [
                'lat' => round((float) $lat, 2),
                'lon' => round((float) $lon, 2),
                'cc' => $rec['country']['iso_code'] ?? $rec['country_code'] ?? '',
                'city' => is_array($rec['city'] ?? null) ? ($rec['city']['names']['en'] ?? '') : ($rec['city'] ?? ''),
            ];
        }
    }
    return $cache[$ip] = $result;
}

/**
 * The days (Y-m-d) from $since until $now, oldest first. Goes by calendar day, not by steps of
 * 24 hours: when the clocks change, 24 hours can touch three days or only one.
 */
function ar_days_between(int $since, int $now): array
{
    $days = [];
    $last = date('Y-m-d', $now);
    for ($d = new DateTime(date('Y-m-d', $since)); $d->format('Y-m-d') <= $last; $d->modify('+1 day')) {
        $days[] = $d->format('Y-m-d');
    }
    return $days;
}

/** Turns a stored line into the event format the map expects. */
function ar_event(array $row): array
{
    $ip = (string) ($row['ip'] ?? '');
    $event = [
        'ts' => $row['t'] ?? 0,
        'ip' => strpos($ip, ':') === false ? preg_replace('/\.0$/', '.x', $ip) : rtrim($ip, ':') . ':…',
        'method' => $row['m'] ?? '',
        'path' => $row['p'] ?? '',
        'status' => $row['s'] ?? 0,
        'category' => $row['c'] ?? 'ok',
        'hostile' => ar_hostile($row),
        'cc' => '', 'city' => '', 'lat' => null, 'lon' => null,
    ];
    $geo = ar_geolocate($ip);
    return $geo ? array_merge($event, $geo) : $event;
}

// ------------------------------------------------------------------ Access control

/**
 * Read key for Arrivals Server: lets another machine fetch the data from api.php without the
 * password. Only the SHA-256 of the key is stored in config.php ('read_key_hash'); the key itself is
 * sent in the X-Arrivals-Key header (over HTTPS). Wrong keys count as failed logins.
 * Returns true if the request carries a valid key, false if it carries none. Ends the request otherwise.
 */
function ar_read_key_auth(): bool
{
    $given = (string) ($_SERVER['HTTP_X_ARRIVALS_KEY'] ?? '');
    if ($given === '') {
        return false;
    }
    ar_require_https();
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    $blocked = ar_login_guard();
    if ($blocked > 0) {
        http_response_code(429);
        header('Retry-After: ' . $blocked);
        exit(json_encode(['ok' => false, 'error' => 'Too many failed attempts.']));
    }
    $stored = strtolower((string) (ar_config()['read_key_hash'] ?? ''));
    if (preg_match('/^[0-9a-f]{64}$/', $stored) !== 1 || !hash_equals($stored, hash('sha256', $given))) {
        ar_login_guard(true);
        http_response_code(401);
        exit(json_encode(['ok' => false, 'error' => 'Read key not accepted.']));
    }
    ar_login_guard(false);
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET') {
        http_response_code(405);
        header('Allow: GET');
        exit(json_encode(['ok' => false, 'error' => 'The read key only allows reading.']));
    }
    return true;
}

/** A new random read key and the line for config.php. Nothing is stored. */
function ar_new_read_key(): array
{
    $key = 'arw_' . rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
    return ['key' => $key, 'line' => "'read_key_hash' => '" . hash('sha256', $key) . "',"];
}

function ar_require_auth(): void
{
    $cfg = ar_config();
    ar_require_https();
    $secret = ar_password_setting();
    if ($secret['kind'] === 'none' || $secret['kind'] === 'invalid') {
        ar_locked_page($secret['kind']);
    }
    $deny = function (int $code, string $text): void {
        http_response_code($code);
        header('Content-Type: text/plain; charset=utf-8');
        header('Cache-Control: no-store');
        exit($text);
    };
    $blocked = ar_login_guard();
    if ($blocked > 0) {
        header('Retry-After: ' . $blocked);
        $deny(429, 'Too many failed logins. Try again in ' . (int) ceil($blocked / 60) . " minutes.\n");
    }
    $user = $_SERVER['PHP_AUTH_USER'] ?? null;
    $pass = $_SERVER['PHP_AUTH_PW'] ?? null;
    // With PHP-FPM the header arrives through the rewrite rule in .htaccess
    $header = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
    if ($user === null && stripos($header, 'basic ') === 0) {
        [$user, $pass] = array_pad(explode(':', (string) base64_decode(substr($header, 6)), 2), 2, '');
    }
    $ok = $user !== null
        && hash_equals((string) $cfg['user'], (string) $user)
        && ($secret['kind'] === 'hash' ? password_verify((string) $pass, $secret['value']) : hash_equals($secret['value'], (string) $pass));
    if (!$ok) {
        if ($user !== null) {
            ar_login_guard(true); // only real attempts count, not the browser's first request without login
        }
        header('WWW-Authenticate: Basic realm="Arrivals", charset="UTF-8"');
        $deny(401, "Login required.\n");
    }
    ar_login_guard(false);
    if ($secret['kind'] === 'plain') {
        ar_password_hash_line((string) $pass); // offered on the map so the plain password can be replaced
    }
}

/**
 * Shown while no usable password is configured. The map stays locked. On the page itself (not the API)
 * a small form turns a chosen password into the line for config.php; nothing is stored, so no
 * command line is needed on hosts without SSH.
 */
function ar_locked_page(string $kind): void
{
    $isPage = basename((string) ($_SERVER['SCRIPT_NAME'] ?? '')) === 'index.php';
    http_response_code(503);
    header('Cache-Control: no-store');
    if (!$isPage) {
        header('Content-Type: text/plain; charset=utf-8');
        exit("Arrivals is locked: no password is set in lib/config.php.\n");
    }
    header("Content-Security-Policy: default-src 'none'; style-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
    header('Content-Type: text/html; charset=utf-8');
    $line = null;
    $error = null;
    if (($_SERVER['REQUEST_METHOD'] ?? '') === 'POST') {
        $pw = (string) ($_POST['password'] ?? '');
        if (strlen($pw) < 12) {
            $error = 'Use at least 12 characters.';
        } elseif ($pw !== (string) ($_POST['repeat'] ?? '')) {
            $error = 'The two passwords differ.';
        } else {
            $line = "'password_hash' => '" . password_hash($pw, PASSWORD_DEFAULT) . "',";
        }
    }
    $h = fn (string $t): string => htmlspecialchars($t, ENT_QUOTES, 'UTF-8');
    $intro = $kind === 'invalid'
        ? 'The value of <code>password_hash</code> in <code>lib/config.php</code> is not a hash. Create one here.'
        : 'No password is set yet. Choose one; this page turns it into the line for <code>lib/config.php</code>. Nothing is stored here.';
    echo '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
        . '<title>Arrivals – set a password</title><link rel="icon" href="brand/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="style.css?v=' . rawurlencode(AR_VERSION) . '"></head>'
        . '<body class="setup"><main class="setup-card"><img src="brand/arrivals.svg" alt="Arrivals" width="103" height="24">'
        . '<h1>Arrivals is locked</h1><p>' . $intro . '</p>';
    if ($line !== null) {
        echo '<p>Open <code>lib/config.php</code>, replace the <code>password</code> or <code>password_hash</code> line with this one, save, and reload:</p>'
            . '<pre class="hashline">' . $h($line) . '</pre>';
    } else {
        echo '<form method="post" autocomplete="off">'
            . ($error ? '<p class="error">' . $h($error) . '</p>' : '')
            . '<label>Password<input type="password" name="password" minlength="12" required autocomplete="new-password"></label>'
            . '<label>Repeat<input type="password" name="repeat" minlength="12" required autocomplete="new-password"></label>'
            . '<button type="submit">Create line for config.php</button></form>';
    }
    echo '</main></body></html>';
    exit;
}

/**
 * /arrivals/?read-key (after login): creates a read key for Arrivals Server. The key is shown once,
 * with the line for config.php; nothing is stored, and each visit creates a new key.
 */
function ar_read_key_page(): void
{
    header("Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    header('Content-Type: text/html; charset=utf-8');
    header('Cache-Control: no-store');
    $h = fn (string $t): string => htmlspecialchars($t, ENT_QUOTES, 'UTF-8');
    $new = ar_new_read_key();
    $active = preg_match('/^[0-9a-fA-F]{64}$/', (string) (ar_config()['read_key_hash'] ?? '')) === 1;
    echo '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
        . '<title>Arrivals – read key</title><link rel="icon" href="brand/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="style.css?v=' . rawurlencode(AR_VERSION) . '"></head>'
        . '<body class="setup"><main class="setup-card"><img src="brand/arrivals.svg" alt="Arrivals" width="103" height="24">'
        . '<h1>Read key for Arrivals Server</h1>'
        . '<p>With this key, your Arrivals Server can fetch the recorded requests of this site. It can only read: no settings, no downloads, no map.</p>'
        . '<p class="muted">' . ($active ? 'A read key is currently set. Using this new one replaces it, and the old key stops working.' : 'No read key is set yet, so no other machine can fetch the data.') . '</p>'
        . '<p><b>1. On your Arrivals Server:</b> save this key as the only line of the key file, for example <code>config/keys/my-website.key</code>. It is shown only now:</p>'
        . '<pre class="hashline" id="key">' . $h($new['key']) . '</pre><button type="button" data-copy="key" hidden>Copy</button>'
        . '<p><b>2. Here on this website:</b> open <code>arrivals/lib/config.php</code> on the webspace, replace the <code>read_key_hash</code> line with this one (or add it) and save:</p>'
        . '<pre class="hashline" id="line">' . $h($new['line']) . '</pre><button type="button" data-copy="line" hidden>Copy</button>'
        . '<p class="muted">Both parts belong together. Reloading this page creates a different key. To revoke access, empty <code>read_key_hash</code>.</p>'
        . '<p><a href="./">Back to the map</a></p>'
        . '</main><script src="js/copy.js?v=' . rawurlencode(AR_VERSION) . '"></script></body></html>';
    exit;
}
