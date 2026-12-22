<?php
// Unit tests for pure functions of lib/arrivals.php. Usage: php tests/unit.php <site dir>
declare(strict_types=1);
$_SERVER['DOCUMENT_ROOT'] = $argv[1];
require $argv[1] . '/arrivals/lib/arrivals.php';
$failures = 0;
function eq($got, $want, string $name): void
{
    global $failures;
    $ok = $got === $want;
    echo ($ok ? '  ok    ' : '  FAIL  ') . $name . ($ok ? '' : ' (got ' . var_export($got, true) . ')') . "\n";
    $failures += $ok ? 0 : 1;
}

echo "Path redaction\n";
eq(ar_strip_query('/'), '/', 'root');
eq(ar_strip_query('/blog/2026/my-first-post'), '/blog/2026/my-first-post', 'slug and year kept');
eq(ar_strip_query('/wp-login.php'), '/wp-login.php', 'attack path kept');
eq(ar_strip_query('/.env'), '/.env', 'dotfile kept');
eq(ar_strip_query('/assets/app.3f9a8c1e2b4d5f60.js'), '/assets/app.3f9a8c1e2b4d5f60.js', 'hashed asset name kept');
eq(ar_strip_query('/user/12345'), '/user/12345', 'short number kept');
eq(ar_strip_query('/user/123456789'), '/user/{id}', 'long number removed');
eq(ar_strip_query('/reset/9F86D081884C7D659A2FEAA0C55AD015'), '/reset/{token}', 'hex token removed');
eq(ar_strip_query('/s/aB3dE5fG7hJ9kL1mN3pQ5r'), '/s/{token}', 'random key removed');
eq(ar_strip_query('/i/eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.SflKxwRJSMeKKF2Q'), '/i/{token}', 'JWT removed');
eq(ar_strip_query('/u/anna%40example.com'), '/u/{email}', 'encoded e-mail removed');
eq(ar_strip_query('/x?a=1&b=2'), '/x?a=…&b=…', 'parameter values removed');

echo "HTTPS detection\n";
$_SERVER = ['HTTPS' => 'on'];
eq(ar_is_https(), true, 'HTTPS=on');
$_SERVER = ['HTTP_X_FORWARDED_PROTO' => 'https'];
eq(ar_is_https(), false, 'X-Forwarded-Proto ignored by default');
$_SERVER = ['SERVER_PORT' => '80'];
eq(ar_is_https(), false, 'plain HTTP');

echo "Days of the last 24 hours\n";
$zone = date_default_timezone_get();
date_default_timezone_set('Europe/Berlin');
$last24 = fn (string $now) => implode(' ', ar_days_between(strtotime($now) - 86400, strtotime($now)));
eq($last24('2026-12-22 12:00'), '2026-12-21 2026-12-22', 'ordinary day: yesterday and today');
eq($last24('2027-03-29 00:30'), '2027-03-27 2027-03-28 2027-03-29', 'after the 23-hour day in March: no day left out');
eq($last24('2026-10-25 23:30'), '2026-10-25', '25-hour day in October: read once, not twice');
eq($last24('2027-01-01 08:00'), '2026-12-31 2027-01-01', 'turn of the year');
date_default_timezone_set($zone);

echo "Rate limit with a fixed clock\n";
$limit = (int) (ar_config()['max_errors_per_minute'] ?? 60);
$_SERVER = ['REMOTE_ADDR' => '203.0.113.7'];
$t = 1800000000 - 1800000000 % 60; // start of a minute
@unlink(AR_DATA . '/rate.json');
$ok = 0;
for ($i = 0; $i < $limit + 10; $i++) {
    $ok += ar_rate_ok('error', $t + 30) ? 1 : 0;
}
eq($ok, $limit, "$limit error pages per IP and minute, the rest refused");
eq(ar_rate_ok('error', $t + 59), false, 'still refused at second 59');
eq(ar_rate_ok('error', $t + 60), true, 'next minute: counter starts again');
@unlink(AR_DATA . '/rate.json');
$ok = 0;
for ($i = 0; $i < $limit; $i++) {
    $ok += ar_rate_ok('error', $t + 59) ? 1 : 0;
}
for ($i = 0; $i < 10; $i++) {
    $ok += ar_rate_ok('error', $t + 60) ? 1 : 0;
}
eq($ok, $limit + 10, 'a run across the minute change is counted in two windows');
$_SERVER = ['REMOTE_ADDR' => '198.51.100.9'];
eq(ar_rate_ok('error', $t + 60), true, 'another IP has its own counter');
$_SERVER = ['REMOTE_ADDR' => '203.0.113.7'];
eq(ar_rate_ok('hit', $t + 60), true, 'page views and error pages are counted separately');
@unlink(AR_DATA . '/rate.json');

echo $failures ? "\n$failures unit test(s) failed\n" : "\nall unit tests passed\n";
exit($failures ? 1 : 0);
