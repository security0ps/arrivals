<?php
// Test router that makes every request look like it comes from outside (TEST-NET-3 address),
// so the HTTPS rules can be tested without exposing a test server to the local network.
// Usage (tests/run.sh): php -S 127.0.0.1:<port> -t <site> tests/external-router.php
$_SERVER['REMOTE_ADDR'] = '203.0.113.7';
$path = (string) parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
$file = $_SERVER['DOCUMENT_ROOT'] . $path;
if (is_dir($file) && is_file(rtrim($file, '/') . '/index.php')) {
    $file = rtrim($file, '/') . '/index.php';
}
if (str_ends_with($file, '.php') && is_file($file) && !preg_match('~/arrivals/(lib|data)/~', $path)) {
    // Run the script here, so it sees the address set above
    $_SERVER['SCRIPT_NAME'] = substr($file, strlen($_SERVER['DOCUMENT_ROOT']));
    $_SERVER['SCRIPT_FILENAME'] = $file;
    chdir(dirname($file));
    require $file;
    return true;
}
return require __DIR__ . '/../docs/router.php';
