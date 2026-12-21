<?php
// Router for local testing with the built-in PHP server. It imitates Apache's ErrorDocument:
// missing files and the protected folders go to /arrivals/hit.php with the error status.
// Usage: php -S 127.0.0.1:8099 -t /tmp/site docs/router.php
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
$file = $_SERVER['DOCUMENT_ROOT'] . $path;
if (preg_match('~^/arrivals/(lib|data)/~', $path)) {
    $code = 403;
} elseif (preg_match('~^/(wp-login\.php|xmlrpc\.php)~', $path)) {
    $code = 410;
} elseif ($path === '/' || is_file($file) || is_dir($file)) {
    return false;
} else {
    $code = 404;
}
$_SERVER['REDIRECT_STATUS'] = $code;
$_SERVER['REDIRECT_URL'] = $path;
$_SERVER['REDIRECT_QUERY_STRING'] = $_SERVER['QUERY_STRING'] ?? '';
$_SERVER['REDIRECT_REQUEST_METHOD'] = $_SERVER['REQUEST_METHOD'];
chdir($_SERVER['DOCUMENT_ROOT'] . '/arrivals');
require $_SERVER['DOCUMENT_ROOT'] . '/arrivals/hit.php';
