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

echo $failures ? "\n$failures unit test(s) failed\n" : "\nall unit tests passed\n";
exit($failures ? 1 : 0);
