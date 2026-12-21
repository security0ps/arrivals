# Arrivals Server (planned)

The central edition for your own server, for example in a homelab. Arrivals Web stays lean and works on its own; Arrivals Server brings several sources together on one map.

Planned sources:

- **Arrivals Web sites**: the server collects their data through a read-only key (PSK) set in each site's `config.php`
- **Syslog**: firewall logs (OPNsense, pfSense, FortiGate/FortiAnalyzer) and Pi-hole, including outgoing connections ("Departures")
- **Local access logs** of nginx or Apache on the same machine

Interface rules:

- **Targets** (the sites or networks you watch) appear on the map, one point each. **Sources** (API, syslog, log file) live in the settings, not on the map
- With one target it looks like Arrivals Web; a target picker appears from two targets on
- Colour stays status, the same five categories. Outgoing connections differ by line style and direction, not by colour
- The same `ui/` as Arrivals Web; controls appear only when the server reports the matching capability

Runs as a service on a machine that is always on. No Docker needed.
