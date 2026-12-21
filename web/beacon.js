// Reports the current page to Arrivals. Include on every page:
// <script src="/arrivals/beacon.js" defer></script>
(function () {
  var script = document.currentScript;
  if (!script || !navigator.sendBeacon) return;
  var url = script.src.replace(/beacon\.js(\?.*)?$/, 'hit.php');
  navigator.sendBeacon(url, new URLSearchParams({ p: location.pathname }));
})();
