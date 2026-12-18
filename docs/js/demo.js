/*
 * Sample traffic generator. Used by the server (DEMO=true) and by the page (?demo).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ArrivalsDemo = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // [city, country, lat, lon, weight]
  const CITIES = [
    ['Frankfurt', 'DE', 50.11, 8.68, 9], ['Berlin', 'DE', 52.52, 13.4, 8], ['Munich', 'DE', 48.14, 11.58, 6],
    ['Hamburg', 'DE', 53.55, 9.99, 5], ['Vienna', 'AT', 48.21, 16.37, 3], ['Zurich', 'CH', 47.37, 8.54, 3],
    ['Amsterdam', 'NL', 52.37, 4.9, 6], ['Paris', 'FR', 48.86, 2.35, 5], ['London', 'GB', 51.51, -0.13, 6],
    ['Dublin', 'IE', 53.35, -6.26, 3], ['Madrid', 'ES', 40.42, -3.7, 2], ['Milan', 'IT', 45.46, 9.19, 2],
    ['Warsaw', 'PL', 52.23, 21.01, 3], ['Prague', 'CZ', 50.08, 14.44, 2], ['Stockholm', 'SE', 59.33, 18.07, 2],
    ['Helsinki', 'FI', 60.17, 24.94, 2], ['Bucharest', 'RO', 44.43, 26.1, 3], ['Kyiv', 'UA', 50.45, 30.52, 2],
    ['Moscow', 'RU', 55.76, 37.62, 6], ['Saint Petersburg', 'RU', 59.93, 30.36, 3], ['Istanbul', 'TR', 41.01, 28.98, 3],
    ['Dubai', 'AE', 25.2, 55.27, 2], ['Tehran', 'IR', 35.69, 51.39, 2], ['Mumbai', 'IN', 19.08, 72.88, 4],
    ['Bengaluru', 'IN', 12.97, 77.59, 3], ['Singapore', 'SG', 1.35, 103.82, 5], ['Jakarta', 'ID', -6.21, 106.85, 3],
    ['Hanoi', 'VN', 21.03, 105.85, 4], ['Bangkok', 'TH', 13.76, 100.5, 2], ['Hong Kong', 'HK', 22.32, 114.17, 4],
    ['Shanghai', 'CN', 31.23, 121.47, 7], ['Beijing', 'CN', 39.9, 116.4, 6], ['Shenzhen', 'CN', 22.54, 114.06, 4],
    ['Seoul', 'KR', 37.57, 126.98, 4], ['Tokyo', 'JP', 35.68, 139.69, 3], ['Sydney', 'AU', -33.87, 151.21, 2],
    ['Ashburn', 'US', 39.04, -77.49, 8], ['New York', 'US', 40.71, -74.01, 4], ['Chicago', 'US', 41.88, -87.63, 3],
    ['Dallas', 'US', 32.78, -96.8, 3], ['San Francisco', 'US', 37.77, -122.42, 4], ['Seattle', 'US', 47.61, -122.33, 3],
    ['Toronto', 'CA', 43.65, -79.38, 2], ['Mexico City', 'MX', 19.43, -99.13, 2], ['São Paulo', 'BR', -23.55, -46.63, 5],
    ['Buenos Aires', 'AR', -34.6, -58.38, 2], ['Lagos', 'NG', 6.52, 3.38, 2], ['Cairo', 'EG', 30.04, 31.24, 2],
    ['Johannesburg', 'ZA', -26.2, 28.05, 2], ['Nairobi', 'KE', -1.29, 36.82, 1]
  ];
  const TOTAL_WEIGHT = CITIES.reduce((sum, c) => sum + c[4], 0);
  const HOSTILE = new Set(['CN', 'RU', 'VN', 'IR', 'BR', 'IN', 'US', 'NG', 'ID', 'UA', 'RO']);
  const PAGES = ['/', '/index.html', '/blog/', '/contact', '/about', '/assets/app.js', '/assets/style.css',
    '/api/v1/status', '/favicon.ico', '/robots.txt', '/images/logo.svg', '/products', '/login', '/sitemap.xml'];
  const PROBES = ['/wp-login.php', '/.env', '/phpmyadmin/', '/.git/config', '/cgi-bin/luci', '/xmlrpc.php',
    '/vendor/phpunit/phpunit/src/Util/PHP/eval-stdin.php', '/boaform/admin/formLogin', '/../../etc/passwd',
    '/actuator/env', '/owa/auth/logon.aspx', '/HNAP1/', '/shell.php', '/.aws/credentials'];

  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const octet = () => Math.floor(Math.random() * 256);

  function pickCity() {
    let r = Math.random() * TOTAL_WEIGHT;
    for (const c of CITIES) if ((r -= c[4]) <= 0) return c;
    return CITIES[0];
  }

  function makeRequest() {
    const [city, cc, lat, lon] = pickCity();
    const hostileShare = HOSTILE.has(cc) ? 0.4 : 0.1;
    const r = Math.random();
    let category, status, path, method = 'GET';
    if (r < hostileShare) {
      path = pick(PROBES);
      if (Math.random() < 0.45) { category = 'blocked'; status = pick([403, 403, 444, 429]); }
      else { category = 'attack'; status = pick([404, 404, 400, 405]); }
      if (Math.random() < 0.3) method = 'POST';
    } else if (r < hostileShare + 0.07) {
      category = 'client'; status = pick([404, 404, 401, 400]); path = pick(PAGES) + 'old';
    } else if (r < hostileShare + 0.085) {
      category = 'error'; status = pick([500, 502, 503, 504]); path = pick(PAGES);
    } else {
      category = 'ok'; status = pick([200, 200, 200, 304, 301]); path = pick(PAGES);
    }
    return {
      ts: Date.now(),
      ip: [1 + Math.floor(Math.random() * 222), octet(), octet(), octet()].join('.'),
      cc, city,
      lat: lat + (Math.random() - 0.5) * 1.2,
      lon: lon + (Math.random() - 0.5) * 1.6,
      method, path, status, category,
      hostile: category === 'attack' || category === 'blocked' // every blocked demo request is a probe
    };
  }

  function start(callback, perSecond = 8) {
    let stopped = false;
    (function next() {
      if (stopped) return;
      callback(makeRequest());
      const wave = 0.7 + 0.5 * Math.sin(Date.now() / 9000);
      setTimeout(next, (1000 / (perSecond * wave)) * (0.4 + Math.random() * 1.2));
    })();
    return () => { stopped = true; };
  }

  /** Sample requests spread over the last `hours`, busier during the day. */
  function history(hours = 24, count = 2500) {
    const now = Date.now();
    const span = hours * 3600000;
    const events = [];
    while (events.length < count) {
      const ts = now - Math.random() * span;
      const hour = new Date(ts).getHours() + new Date(ts).getMinutes() / 60;
      const busy = 0.25 + 0.75 * Math.max(0, Math.sin(((hour - 6) / 16) * Math.PI));
      if (Math.random() > busy) continue;
      events.push({ ...makeRequest(), ts });
    }
    return events.sort((a, b) => a.ts - b.ts);
  }

  return { start, history };
});
