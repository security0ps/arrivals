# Third-party parts and data

| Part | Where | License |
|---|---|---|
| [d3-geo](https://github.com/d3/d3-geo), [d3-array](https://github.com/d3/d3-array) | `ui/vendor/` | ISC and GeographicLib notice. See `d3-array-LICENSE.txt` and `d3-geo-LICENSE.txt` alongside the JavaScript files |
| Country shapes from [Natural Earth](https://www.naturalearthdata.com/) 1:50m (`world.js` simplified) | `ui/js/world.js`, `ui/js/world-detail.js` | public domain |
| [MaxMind DB Reader for PHP](https://github.com/maxmind/MaxMind-DB-Reader-php) 1.12.1, unchanged | `web/lib/MaxMind/` | Apache 2.0, see `web/lib/MaxMind/LICENSE` |
| [DB-IP IP to City Lite](https://db-ip.com/db/download/ip-to-city-lite) | downloaded at runtime to `data/geoip.mmdb`, not part of this repository | CC BY 4.0. The map shows the required credit "IP geolocation by DB-IP" |
