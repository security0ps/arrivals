<?php
// Security regression tests against a running Arrivals Web (see tests/run.sh).
// Usage: php tests/security.php <site dir> <local base url> [<base url of the external test router>]
declare(strict_types=1);

[$site, $base, $ext] = [$argv[1], $argv[2], $argv[3] ?? ''];
$dir = "$site/arrivals";
$cfgFile = "$dir/lib/config.php";
$pass = 'correct horse battery 42';
$failures = 0;

function check(bool $ok, string $name): void
{
    global $failures;
    echo ($ok ? '  ok    ' : '  FAIL  ') . $name . "\n";
    $failures += $ok ? 0 : 1;
}

/** Minimal HTTP client: returns [status, headers (lower-case names), body]. Never follows redirects. */
function req(string $method, string $url, array $headers = [], ?string $body = null, ?string $auth = null): array
{
    if ($auth !== null) {
        $headers[] = 'Authorization: Basic ' . base64_encode($auth);
    }
    $ctx = stream_context_create(['http' => [
        'method' => $method, 'header' => implode("\r\n", $headers), 'content' => $body ?? '',
        'ignore_errors' => true, 'follow_location' => 0, 'timeout' => 10,
    ]]);
    $out = @file_get_contents($url, false, $ctx);
    $status = 0;
    $h = [];
    foreach ($http_response_header ?? [] as $line) {
        if (preg_match('#^HTTP/\S+ (\d+)#', $line, $m)) {
            $status = (int) $m[1];
        } elseif (str_contains($line, ':')) {
            [$k, $v] = explode(':', $line, 2);
            $h[strtolower(trim($k))] = trim($v);
        }
    }
    return [$status, $h, (string) $out];
}

function config(array $over): void
{
    global $cfgFile;
    // Local requests may use plain HTTP only with dev_mode (the external test server never qualifies)
    file_put_contents($cfgFile, '<?php return ' . var_export($over + ['dev_mode' => true], true) . ';');
}

function today(): string
{
    global $dir;
    return "$dir/data/events-" . date('Y-m-d') . '.jsonl';
}

$hash = password_hash($pass, PASSWORD_DEFAULT);
config(['password_hash' => $hash]);
$app = "$base/arrivals/";
$api = "$base/arrivals/api.php";

echo "Authentication\n";
check(req('GET', $app)[0] === 401, 'no login: 401');
check(req('GET', $app, [], null, 'admin:wrong')[0] === 401, 'wrong password: 401');
[$s, $h] = req('GET', $app, [], null, "admin:$pass");
check($s === 200, 'correct password (hash): 200');

echo "Security headers\n";
check(str_contains($h['content-security-policy'] ?? '', "default-src 'none'"), 'CSP default-src none');
check(str_contains($h['content-security-policy'] ?? '', "frame-ancestors 'none'"), 'CSP frame-ancestors none');
check(($h['x-frame-options'] ?? '') === 'DENY', 'X-Frame-Options DENY');
check(($h['x-content-type-options'] ?? '') === 'nosniff', 'nosniff');
check(($h['referrer-policy'] ?? '') === 'no-referrer', 'Referrer-Policy no-referrer');
check(($h['cache-control'] ?? '') === 'no-store', 'Cache-Control no-store');
check(!isset($h['strict-transport-security']), 'no HSTS from PHP unless configured');
[, $h401] = req('GET', $app);
check(isset($h401['content-security-policy']), 'headers also on 401');

echo "Failed-login lock\n";
@unlink("$dir/data/auth.json");
for ($i = 0; $i < 10; $i++) {
    req('GET', $api, [], null, "admin:wrong$i");
}
[$s, $h] = req('GET', $api, [], null, "admin:$pass");
check($s === 429, 'blocked after 10 wrong passwords, also for the right one');
check((int) ($h['retry-after'] ?? 0) > 0, 'Retry-After set');
check(!str_contains((string) file_get_contents("$dir/data/auth.json"), '127.0.0.1'), 'no plain IP in auth.json');
@unlink("$dir/data/auth.json");
for ($i = 0; $i < 12; $i++) {
    req('GET', $api);
}
check(req('GET', $api, [], null, "admin:$pass")[0] === 200, 'requests without login do not count');

echo "Login counters unavailable (fail closed)\n";
$auth = "$dir/data/auth.json";
@unlink($auth);
@mkdir($auth); // a directory where the file should be: cannot be read
[$s, $h, $b] = req('GET', $app, [], null, "admin:$pass");
check($s === 503 && ($h['cache-control'] ?? '') === 'no-store', 'counters unreadable: login answers 503, no-store');
check(!str_contains($b, 'auth.json') && !str_contains($b, $dir), 'no path or file name shown to the visitor');
config(['password_hash' => $hash, 'read_key_hash' => hash('sha256', 'arw_test')]);
[$s, , $b] = req('GET', "$api?info", ['X-Arrivals-Key: arw_test']);
check($s === 503 && (json_decode($b, true)['ok'] ?? null) === false, 'counters unreadable: read key answers 503');
config(['password_hash' => $hash]);
rmdir($auth);
file_put_contents($auth, 'damaged{');
check(req('GET', $app, [], null, "admin:$pass")[0] === 503, 'damaged counter file: 503, not reset to "no failures"');
check(file_get_contents($auth) === 'damaged{', 'damaged file kept for inspection');
unlink($auth);
check(req('GET', $app, [], null, "admin:$pass")[0] === 200, 'works again once the file is removed');
req('GET', $app, [], null, 'admin:wrong-a');
$before = (string) file_get_contents($auth);
@mkdir("$auth.tmp"); // writing the new state fails
check(req('GET', $app, [], null, 'admin:wrong-b')[0] === 503, 'counters cannot be written: 503');
check(file_get_contents($auth) === $before, 'previous valid state kept when writing fails');
rmdir("$auth.tmp");
check(req('GET', $app, [], null, "admin:$pass")[0] === 200, 'works again once writing is possible');
@unlink($auth);

echo "Locked installation and password setup\n";
config([]);
[$s, , $b] = req('GET', $app);
check($s === 503 && str_contains($b, '<form'), 'no password: locked, setup form shown');
check(req('GET', $api)[0] === 503, 'no password: API locked');
[$s, , $b] = req('POST', $app, ['Content-Type: application/x-www-form-urlencoded'], http_build_query(['password' => 'short', 'repeat' => 'short']));
check(str_contains($b, 'at least 12'), 'setup rejects short passwords');
[$s, , $b] = req('POST', $app, ['Content-Type: application/x-www-form-urlencoded'], http_build_query(['password' => $pass, 'repeat' => $pass]));
preg_match("/'password_hash' => '([^']+)'/", html_entity_decode($b, ENT_QUOTES), $m);
check(isset($m[1]) && password_verify($pass, $m[1]), 'setup creates a valid hash line');
check(!file_exists("$dir/lib/config.php") || !str_contains((string) file_get_contents($cfgFile), '$2y$'), 'setup stores nothing');
config(['password_hash' => 'not-a-hash']);
check(req('GET', $app)[0] === 503, 'password_hash that is not a hash: locked');
config(['password' => $pass]);
[$s, , $b] = req('GET', $api, [], null, "admin:$pass");
$line = json_decode($b, true)['passwordHashLine'] ?? '';
check($s === 200 && str_starts_with($line, "'password_hash' => '\$2"), 'legacy plain password works and offers the hash line');
config(['password_hash' => $hash]);

echo "Cross-site request protection\n";
[$s, , $b] = req('POST', "$api?action=geoip", [], '', "admin:$pass");
check($s === 403, 'database download without the map header: 403');
[$s] = req('POST', "$api?action=geoip", ['X-Arrivals: action', 'Origin: https://evil.example'], '', "admin:$pass");
check($s === 403, 'database download from another origin: 403');

echo "Stored files\n";
@file_put_contents(today(), '');
check(req('GET', "$base/arrivals/data/events-" . date('Y-m-d') . '.jsonl')[0] === 403, 'data/ not readable');
check(req('GET', "$base/arrivals/lib/config.php")[0] === 403, 'lib/config.php not readable');
check(req('GET', "$base/arrivals/lib/cleanup.php")[0] === 403, 'lib/cleanup.php not reachable');

echo "Privacy\n";
@unlink("$dir/data/rate.json");
$before = count(file(today()) ?: []);
req('GET', "$base/reset/9f86d081884c7d659a2feaa0c55ad015?token=abc&email=anna%40example.com");
req('GET', "$base/unsubscribe/anna@example.com");
req('GET', "$base/blog/2026/my-first-post");
req('GET', "$base/order/550e8400-e29b-41d4-a716-446655440000");
$rows = array_map(fn ($l) => json_decode($l, true), array_slice(file(today()) ?: [], $before));
$paths = array_column($rows, 'p');
check(in_array('/reset/{token}?token=…&email=…', $paths, true), 'token in path and parameter values removed');
check(in_array('/unsubscribe/{email}', $paths, true), 'e-mail address removed');
check(in_array('/blog/2026/my-first-post', $paths, true), 'ordinary path kept');
check(in_array('/order/{uuid}', $paths, true), 'UUID removed');
check(!array_filter($rows, fn ($r) => !str_ends_with($r['ip'], '.0')), 'IP addresses shortened');

echo "Rate limit for error pages\n";
@unlink("$dir/data/rate.json");
$before = count(file(today()) ?: []);
for ($i = 0; $i < 70; $i++) {
    req('GET', "$base/probe-$i");
}
check(count(file(today()) ?: []) - $before === 60, 'at most 60 error pages per IP and minute recorded');

echo "Traffic explorer data\n";
@unlink("$dir/data/auth.json");
[$s, , $b] = req('GET', $api, [], null, "admin:$pass");
$d = json_decode($b, true);
$requested = array_column($d['paths']['requested'] ?? [], 0);
$suspicious = array_column($d['paths']['suspicious'] ?? [], 0);
check(in_array('/blog/2026/my-first-post', $requested, true), 'top paths: ordinary page counted as requested');
check(in_array('/probe-1', $requested, true) || in_array('/probe-1', $suspicious, true), 'top paths: missing pages counted');
check(!array_filter(array_merge($requested, $suspicious), fn ($p) => str_contains($p, '@') || str_contains($p, '9f86d0')), 'top paths use the redacted paths');
check(count($d['paths']['requested']) <= 100 && count($d['paths']['suspicious']) <= 100, 'top paths limited to 100 each');
$st = $d['storage'] ?? [];
check(($st['days'] ?? 0) >= 1 && ($st['events'] ?? 0) === array_sum(array_map('filesize', glob("$dir/data/events-*.jsonl"))), 'storage counts the stored days');
check(count($d['events'] ?? []) > 60 && count($d['events']) <= 1000, 'latest requests for search (up to 1,000)');

echo "Retention\n";
$old = "$dir/data/events-" . date('Y-m-d', strtotime('-10 days')) . '.jsonl';
$kept = "$dir/data/events-" . date('Y-m-d', strtotime('-3 days')) . '.jsonl';
file_put_contents($old, '');
file_put_contents($kept, '');
touch($old); // recent file time: the date in the name decides
file_put_contents("$dir/data/cleanup.stamp", '2000-01-01');
req('GET', $api, [], null, "admin:$pass");
check(!file_exists($old), 'day older than retention_days deleted (by date in name)');
check(file_exists($kept), 'day within retention kept');
check(trim((string) file_get_contents("$dir/data/cleanup.stamp")) === date('Y-m-d'), 'cleanup runs once per day');

echo "HTTPS\n";
if ($ext === '') {
    echo "  skip  no non-local address available\n";
} else {
    [$s, $h] = req('GET', "$ext/arrivals/");
    check($s === 301 && str_starts_with($h['location'] ?? '', 'https://'), 'plain HTTP redirected to HTTPS');
    check(req('POST', "$ext/arrivals/api.php")[0] === 403, 'plain HTTP POST refused');
    check(req('GET', "$ext/arrivals/", ['X-Forwarded-Proto: https'])[0] === 301, 'spoofed X-Forwarded-Proto ignored');
    check(req('GET', "$ext/arrivals/", [], null, "admin:$pass")[0] === 301, 'password not checked over plain HTTP');
    check(req('GET', "$ext/arrivals/", ['Host: localhost'], null, "admin:$pass")[0] === 301, 'Host: localhost does not count as local');
}
config(['password_hash' => $hash, 'dev_mode' => false]);
[$s, $h] = req('GET', $app, [], null, "admin:$pass");
check($s === 301 && str_starts_with($h['location'] ?? '', 'https://'), 'loopback without dev_mode: redirected to HTTPS too');
config(['password_hash' => $hash]);

echo "Hiding a hint\n";
@unlink("$dir/data/settings.json");
[, , $b] = req('GET', $api, [], null, "admin:$pass");
$hint = json_decode($b, true)['securityHints'][0] ?? '';
$json = ['Content-Type: application/json'];
[$s] = req('POST', "$api?action=hide-hint", $json, json_encode(['text' => $hint]), "admin:$pass");
check($s === 403, 'hide hint without the map header: 403');
[$s] = req('POST', "$api?action=hide-hint", array_merge($json, ['X-Arrivals: action', 'Origin: https://evil.example']), json_encode(['text' => $hint]), "admin:$pass");
check($s === 403, 'hide hint from another origin: 403');
$otherPort = preg_replace('/:(\d+)$/', ':1', $base);
[$s] = req('POST', "$api?action=hide-hint", array_merge($json, ['X-Arrivals: action', "Origin: $otherPort"]), json_encode(['text' => $hint]), "admin:$pass");
check($s === 403, 'same host, other port: 403');
[$s] = req('POST', "$api?action=hide-hint", array_merge($json, ['X-Arrivals: action', 'Origin: ' . str_replace('http://', 'https://', $base)]), json_encode(['text' => $hint]), "admin:$pass");
check($s === 403, 'same host, other scheme: 403');
[$s] = req('POST', "$api?action=hide-hint", array_merge($json, ['X-Arrivals: action', 'Origin: null']), json_encode(['text' => $hint]), "admin:$pass");
check($s === 403, 'Origin null: 403');
[, , $b] = req('POST', "$api?action=hide-hint", array_merge($json, ['X-Arrivals: action']), json_encode(['text' => 'made-up text']), "admin:$pass");
check((json_decode($b, true)['ok'] ?? null) === false, 'only hints that are shown can be hidden');
[$s, , $b] = req('POST', "$api?action=hide-hint", array_merge($json, ['X-Arrivals: action', "Origin: $base"]), json_encode(['text' => $hint]), "admin:$pass");
check($s === 200 && (json_decode($b, true)['ok'] ?? false) === true, 'map hides the hint');
[, , $b] = req('GET', $api, [], null, "admin:$pass");
check($hint !== '' && count(json_decode($b, true)['securityHints'] ?? [1]) === 0, 'hidden hint stays hidden for every browser');
check(!str_contains((string) @file_get_contents("$dir/data/settings.json"), 'web root'), 'only a hash of the hint is stored');
@unlink("$dir/data/settings.json");

echo "Read key for Arrivals Server\n";
@unlink("$dir/data/auth.json");
[$s, , $b] = req('GET', "$app?read-key", [], null, "admin:$pass");
preg_match('#<pre class="hashline" id="key">(arw_[A-Za-z0-9_-]+)</pre>#', $b, $k);
preg_match("#'read_key_hash' => '([0-9a-f]{64})'#", html_entity_decode($b, ENT_QUOTES), $kh);
$key = $k[1] ?? '';
check($s === 200 && $key !== '' && ($kh[1] ?? '') === hash('sha256', $key), 'read-key page creates a key and its config line');
check(req('GET', "$app?read-key")[0] === 401, 'read-key page needs the login');
[, , $b] = req('GET', $app, [], null, "admin:$pass");
check(str_contains($b, 'href="./?read-key"') && str_contains($b, 'github.com/security0ps/arrivals') && !str_contains($b, '@VERSION@'), 'map links the read key page, GitHub and shows the version');
check(req('GET', "$api?info", ["X-Arrivals-Key: $key"])[0] === 401, 'key not accepted while read_key_hash is empty');
config(['password_hash' => $hash, 'read_key_hash' => hash('sha256', $key)]);
@unlink("$dir/data/auth.json");
[$s, , $b] = req('GET', "$api?info", ["X-Arrivals-Key: $key"]);
$info = json_decode($b, true);
check($s === 200 && ($info['edition'] ?? '') === 'web' && ($info['access'] ?? '') === 'read-key', 'info with the key');
check(isset($info['storage']['total']), 'info reports the storage used');
[$s, , $b] = req('GET', $api, ["X-Arrivals-Key: $key"]);
$d = json_decode($b, true);
check($s === 200 && isset($d['events'], $d['cursor']), 'data with the key');
check(!array_key_exists('securityHints', $d) && !array_key_exists('passwordHashLine', $d), 'no owner hints for the key');
check(req('GET', "$api?summary", ["X-Arrivals-Key: $key"])[0] === 200, 'replay overview with the key');
check(req('POST', "$api?action=geoip", ["X-Arrivals-Key: $key", 'X-Arrivals: action'])[0] === 405, 'key cannot start the database download');
check(req('POST', "$api?action=hide-hint", ["X-Arrivals-Key: $key", 'X-Arrivals: action'])[0] === 405, 'key cannot change settings');
check(req('GET', $app, ["X-Arrivals-Key: $key"])[0] === 401, 'key does not open the map');
check(req('GET', "$app?read-key", ["X-Arrivals-Key: $key"])[0] === 401, 'key cannot create new keys');
check(req('GET', $api, ['X-Arrivals-Key: arw_wrong'])[0] === 401, 'wrong key: 401');
for ($i = 0; $i < 10; $i++) {
    req('GET', $api, ["X-Arrivals-Key: arw_wrong$i"]);
}
[$s, $h] = req('GET', $api, ["X-Arrivals-Key: $key"]);
check($s === 429 && (int) ($h['retry-after'] ?? 0) > 0, 'blocked after 10 wrong keys, also for the right one');
@unlink("$dir/data/auth.json");
if ($ext !== '') {
    [$s] = req('GET', "$ext/arrivals/api.php?info", ["X-Arrivals-Key: $key"]);
    check($s === 301, 'key not checked over plain HTTP');
}
config(['password_hash' => $hash]);

echo "Data outside the web root\n";
$outside = sys_get_temp_dir() . '/arrivals-data-' . getmypid();
@mkdir($outside);
[, , $b] = req('GET', $api, [], null, "admin:$pass");
check(count(json_decode($b, true)['securityHints'] ?? []) > 0, 'hint shown while data is inside the web root');
config(['password_hash' => $hash, 'data_dir' => $outside]);
[$s, , $b] = req('GET', $api, [], null, "admin:$pass");
check($s === 200 && file_exists($outside . '/' . basename(today())), 'data moved to data_dir on first visit');
check(count(json_decode($b, true)['securityHints'] ?? []) === 0, 'no hint once data is outside');
array_map('unlink', glob("$outside/*") ?: []);
@rmdir($outside);

echo $failures ? "\n$failures test(s) failed\n" : "\nall security tests passed\n";
exit($failures ? 1 : 0);
