<?php
// Public endpoint. Two jobs:
//  1. Error document: Apache sends 403/404/410 responses here (ErrorDocument in the site's .htaccess).
//     The request is recorded and the normal error page is shown.
//  2. Page views: beacon.js posts the visited path here.

declare(strict_types=1);
require __DIR__ . '/lib/arrivals.php';

$ua = substr($_SERVER['HTTP_USER_AGENT'] ?? '', 0, 300);
$redirectStatus = (int) ($_SERVER['REDIRECT_STATUS'] ?? 0);

if ($redirectStatus >= 400) {
    $path = $_SERVER['REDIRECT_URL'] ?? parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?? '/';
    if (!empty($_SERVER['REDIRECT_QUERY_STRING'])) {
        $path .= '?' . $_SERVER['REDIRECT_QUERY_STRING'];
    }
    $method = $_SERVER['REDIRECT_REQUEST_METHOD'] ?? $_SERVER['REQUEST_METHOD'] ?? 'GET';
    // A scanner can send thousands of requests a minute; only the first ones per minute are recorded
    if (ar_rate_ok('error')) {
        ar_record($method, $path, $redirectStatus, $ua);
    }

    http_response_code($redirectStatus);
    header('X-Content-Type-Options: nosniff');
    $page = ar_config()['error_pages'][$redirectStatus] ?? null;
    $file = $page ? realpath(($_SERVER['DOCUMENT_ROOT'] ?? '') . $page) : false;
    if ($file && is_file($file)) {
        header('Content-Type: text/html; charset=utf-8');
        readfile($file);
    } else {
        header('Content-Type: text/plain; charset=utf-8');
        echo $redirectStatus === 404 ? "Not Found\n" : ($redirectStatus === 410 ? "Gone\n" : "Forbidden\n");
    }
    exit;
}

if (($_SERVER['REQUEST_METHOD'] ?? '') === 'POST') {
    $path = (string) ($_POST['p'] ?? '');
    if ($path !== '' && $path[0] === '/' && strlen($path) <= 300 && ar_rate_ok('hit')) {
        ar_record('GET', $path, 200, $ua);
    }
}
http_response_code(204);
