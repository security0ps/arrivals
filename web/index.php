<?php
// Entry point: asks for the login, then serves the map.
declare(strict_types=1);
require __DIR__ . '/lib/arrivals.php';

ar_security_headers();
ar_require_auth();
if (isset($_GET['read-key'])) {
    ar_read_key_page(); // read key for Arrivals Server
}
header('Content-Type: text/html; charset=utf-8');
readfile(__DIR__ . '/app.html');
