/* Arrivals front end: draws the map, animates incoming requests and fills the tables. */
(function () {
  'use strict';

  const CATEGORIES = {
    ok: { label: 'Normal', color: '#68c6a0' },
    client: { label: 'Client error', color: '#8fa3b8' },
    attack: { label: 'Attack', color: '#d9ac68' },
    blocked: { label: 'Blocked', color: '#ed807c' },
    error: { label: 'Server error', color: '#b49be0' }
  };
  const MAP = { ocean: '#0d0f11', grid: '#171b1e', land: '#20262a', border: '#353c40', texture: '#30373b', label: '#e2e7e9' };
  const MAX_ARCS = 400;
  const LOG_SIZE = 40;          // rows shown without a filter
  const LOG_FILTERED = 150;     // rows shown while filtering or searching
  const LOG_KEEP = 2000;        // requests kept in the browser for search and filters
  // Periods for the attack sources list; the choice is remembered in the browser
  const ATTACK_WINDOWS = {
    '15m': { ms: 15 * 60 * 1000, label: 'last 15 min' },
    '1h': { ms: 60 * 60 * 1000, label: 'last hour' },
    '24h': { ms: 24 * 60 * 60 * 1000, label: 'last 24 hours' }
  };
  const SOURCE_FADE_MS = 3 * 60 * 1000;
  const POLL_MS = 3000;
  const RETRY_MAX_MS = 5 * 60 * 1000;
  const MAX_ZOOM = 15;
  const DETAIL_ZOOM = 2.5;  // from here on the finer map is used
  const CENTER_ZOOM = 2;    // the button for centering zooms in at least this far
  // Next to this script, with the same ?v=, so that an update never mixes old and new files
  const DETAIL_URL = document.currentScript.src.replace('app.js', 'world-detail.js');
  const ARC_STYLE = {
    normal: { path: 0.12, pathWidth: 0.8, trail: 1.3, head: 1.4, alpha: 0.75 },
    notice: { path: 0.17, pathWidth: 0.85, trail: 1.6, head: 1.65, alpha: 0.9 },
    hostile: { path: 0.3, pathWidth: 1, trail: 2.4, head: 2.6, alpha: 1 }
  };

  const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
  const countryName = (cc) => { try { return cc ? regionNames.of(cc) : 'Unknown'; } catch { return cc; } };

  const el = (id) => document.getElementById(id);
  const canvas = el('map');
  const ctx = canvas.getContext('2d');
  const stage = el('stage');

  const state = {
    server: { name: 'web server', lat: 50.11, lon: 8.68 },
    // Arrivals Server only: the watched websites (null in Arrivals Web), and the chosen one ('' = all)
    targets: null,
    target: '',
    hidden: new Set(),
    paused: false,
    view: { k: 1, x: 0, y: 0 }, // zoom factor and pan offset on top of the fitted map
    drag: null,
    arcs: [],
    impacts: [],
    sources: new Map(),
    totals: { total: 0, byCategory: {}, byCountry: {}, since: Date.now() },
    attackLog: [],
    perSecond: new Array(60).fill(0),
    currentSecond: Math.floor(Date.now() / 1000),
    log: [],
    logDirty: true,
    cursor: null,
    demo: false,
    replay: null,
    attackWindow: '24h',
    // Filters: country (from the map or the lists), exact path (from the lists), search text;
    // the status filter is state.hidden
    filter: { cc: '', path: '', q: '' },
    paths: { requested: new Map(), suspicious: new Map() },
    pathKind: 'requested',
    found: new Set(),   // country/path filters already completed with the last 24 hours
    finding: '',        // the one being loaded
    epoch: 0,           // counts restarts of the view; answers from before a restart are dropped
    storage: null
  };

  // ------------------------------------------------------------ Filters
  //
  // One filter for the log, the map and the lists: status (legend), country and search text.

  const filtering = () => !!(state.filter.cc || state.filter.path || state.filter.q || state.hidden.size);

  function matches(req) {
    if (state.hidden.has(req.category)) return false;
    if (state.filter.cc && req.cc !== state.filter.cc) return false;
    if (state.filter.path && req.path !== state.filter.path) return false;
    const q = state.filter.q;
    if (!q) return true;
    if (!req._text) {
      req._text = [req.path, req.ip, req.city, req.cc, countryName(req.cc), req.method, req.status,
        CATEGORIES[req.category] && CATEGORIES[req.category].label, targetName(req.target)].join(' ').toLowerCase();
    }
    return req._text.includes(q);
  }

  function setFilter(change) {
    Object.assign(state.filter, change);
    if (change.all) {
      state.filter = { cc: '', path: '', q: '' };
      state.hidden.clear();
      document.querySelectorAll('#legend button').forEach((b) => b.setAttribute('aria-pressed', 'true'));
    }
    el('search').value = state.filter.q;
    const chip = el('ccChip');
    chip.hidden = !state.filter.cc;
    chip.textContent = state.filter.cc ? countryName(state.filter.cc) + ' ×' : '';
    const pathChip = el('pathChip');
    pathChip.hidden = !state.filter.path;
    pathChip.textContent = state.filter.path ? state.filter.path + ' ×' : '';
    el('clearFilters').hidden = !filtering();
    state.logDirty = true;
    renderLog();
    findOlder();
  }

  // The browser only holds the latest requests of today. "Attack sources" covers 24 hours, so a
  // country or path filter asks the server for the newest 500 matching requests of the last 24 hours
  // and adds them to the log (not to the totals). Not in the demo and not during a replay.
  // Runs when a filter is set and again whenever the log starts over with a filter still active
  // (after a replay, after a longer break in the background, at midnight).
  const filterKey = () => (state.filter.cc || state.filter.path ? JSON.stringify([state.filter.cc, state.filter.path]) : '');

  async function findOlder() {
    const { cc, path } = state.filter;
    const key = filterKey();
    if (!key || state.demo || state.replay || state.found.has(key)) return;
    const epoch = state.epoch;
    state.found.add(key);
    state.finding = key;
    renderLog();
    try {
      const q = (cc ? '&cc=' + encodeURIComponent(cc) : '') + (path ? '&path=' + encodeURIComponent(path) : '');
      const data = await fetchJson('api.php?find' + q + targetQuery());
      if (state.epoch !== epoch) return; // a replay started or the log was loaded again meanwhile
      const id = (r) => r.ts + '|' + r.ip + '|' + r.path + '|' + (r.target || '');
      const seen = new Set(state.log.map(id));
      const older = (data.events || []).filter((r) => !seen.has(id(r)));
      if (older.length) {
        state.log = older.concat(state.log).sort((a, b) => a.ts - b.ts);
        if (state.log.length > LOG_KEEP * 1.5) trimLog();
      }
    } catch {
      if (state.epoch !== epoch) return;
      state.found.delete(key); // try again next time
    }
    if (state.finding === key) state.finding = '';
    state.logDirty = true;
    renderLog();
  }

  // Shortens the log to LOG_KEEP. The oldest requests go first, but those of the active country or path
  // filter stay as long as possible. Other filters have to ask the server again afterwards.
  function trimLog() {
    const { cc, path } = state.filter;
    const key = filterKey();
    let excess = state.log.length - LOG_KEEP;
    if (key) {
      state.log = state.log.filter((r) => {
        if (excess <= 0 || ((!cc || r.cc === cc) && (!path || r.path === path))) return true;
        excess--;
        return false;
      });
    }
    if (excess > 0) state.log.splice(0, excess);
    state.found = new Set(state.found.has(key) ? [key] : []);
  }

  // Paths counted for the "Top paths" list: suspicious (attacks, blocked) or everything else
  function countPath(req, w) {
    if (!req.path) return;
    const map = state.paths[isHostile(req) ? 'suspicious' : 'requested'];
    map.set(req.path, (map.get(req.path) || 0) + w);
    if (map.size > 20000) for (const [k, n] of map) if (n <= 1) map.delete(k);
  }

  // Current time of the view: the replay clock during a replay, otherwise now
  const clock = () => (state.replay ? state.replay.virtual : Date.now());

  let width = 0, height = 0, dpr = 1;
  let projection = null, background = null;
  let origin = [0, 0];   // a fixed place on the map, to follow how far it was moved
  let points = [];       // where the connections end: one point per website, with its label

  // Land without Antarctica: the map is fitted to this so the continents sit in the middle
  const fitShape = {
    type: 'MultiPolygon',
    coordinates: window.WORLD.land.filter((poly) => poly[0].some(([, lat]) => lat > -60))
  };

  // ------------------------------------------------------------ Map

  function resize() {
    const middle = state.view.k > 1 && projection ? middleOfView() : null;
    width = Math.max(320, canvas.clientWidth);
    height = Math.max(200, canvas.clientHeight);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = width * dpr;
    canvas.height = height * dpr;

    buildProjection();
    if (middle) {
      // The same place stays in the middle, whatever the new size is
      const [x, y] = middle();
      state.view.x += width / 2 - x;
      state.view.y += height / 2 - y;
      buildProjection();
    }
    placeTargets();

    drawBackground();
    state.arcs = [];
    for (const s of state.sources.values()) [s.x, s.y] = projection([s.lon, s.lat]);
  }

  // Remembers the place in the middle of the map; the result says where it is after a new projection
  function middleOfView() {
    const at = [width / 2, height / 2];
    const place = projection.invert(at);
    const back = place && place.every(isFinite) && projection(place);
    if (back && Math.hypot(back[0] - at[0], back[1] - at[1]) < 1) return () => projection(place);
    // Beside the globe there is no place: keep the position relative to the map
    const s = projection.scale(), [tx, ty] = projection.translate();
    return () => {
      const f = projection.scale() / s, [nx, ny] = projection.translate();
      return [nx + (at[0] - tx) * f, ny + (at[1] - ty) * f];
    };
  }

  // Fits the continents into the canvas, then applies zoom and pan
  function buildProjection() {
    projection = d3.geoNaturalEarth1()
      .rotate([-centerLon(), 0])
      .fitExtent([[16, 16], [width - 16, height - 16]], fitShape);
    const { k, x, y } = state.view;
    const [tx, ty] = projection.translate();
    const cx = width / 2, cy = height / 2;
    projection.scale(projection.scale() * k).translate([cx + (tx - cx) * k + x, cy + (ty - cy) * k + y]);
  }

  // ------------------------------------------------------------ Websites (targets)

  const targetQuery = () => (state.target ? '&target=' + encodeURIComponent(state.target) : '');
  const severalTargets = () => !!state.targets && state.targets.length > 1;
  function targetName(id) {
    const t = id && state.targets && state.targets.find((x) => x.id === id);
    return t ? t.name : '';
  }

  // Middle of the map: the web server, or the mean direction of all websites. It does not depend on
  // the chosen one, so the map does not turn when another website is picked.
  function centerLon() {
    const list = (state.targets || []).filter((t) => t.lat != null);
    if (!list.length) return state.server.lon;
    let x = 0, y = 0;
    for (const t of list) { x += Math.cos(t.lon * Math.PI / 180); y += Math.sin(t.lon * Math.PI / 180); }
    return Math.hypot(x, y) < 0.01 ? list[0].lon : Math.atan2(y, x) * 180 / Math.PI;
  }

  // Places the end points. Websites at (nearly) the same spot, for example at the same host, are
  // stacked below each other so that every one stays visible with its name.
  const STACK = 19;
  function placeTargets() {
    origin = projection([centerLon(), 0]);
    const shown = state.targets
      ? state.targets.filter((t) => t.lat != null && (!state.target || t.id === state.target))
      : [{ id: '', ...state.server }];
    const groups = [];
    for (const t of shown) {
      const [x, y] = projection([t.lon, t.lat]);
      const near = groups.find((g) => Math.hypot(g.x - x, g.y - y) < STACK);
      if (near) near.list.push(t); else groups.push({ x, y, list: [t] });
    }
    // Stacks that would grow into each other become one
    for (let i = 0; i < groups.length; i++) {
      for (let j = groups.length - 1; j > i; j--) {
        const a = groups[i], b = groups[j];
        if (Math.abs(a.x - b.x) < STACK && Math.abs(a.y - b.y) < ((a.list.length + b.list.length) / 2) * STACK) {
          a.list.push(...b.list);
          groups.splice(j, 1);
          j = groups.length;
        }
      }
    }
    points = groups.flatMap((g) => g.list.map((t, i) => (
      { id: t.id, name: t.name, x: g.x, y: g.y + (i - (g.list.length - 1) / 2) * STACK })));

    // Labels: right of the point, or left of it if another point or label is in the way
    ctx.font = LABEL_FONT;
    const taken = points.map((p) => [p.x - 7, p.y - 7, p.x + 7, p.y + 7]);
    const free = (r) => r[0] >= 0 && r[2] <= width && !taken.some((t) => r[0] < t[2] && r[2] > t[0] && r[1] < t[3] && r[3] > t[1]);
    const stacked = points.length > 1;
    for (const p of points) {
      const tw = ctx.measureText(p.name).width;
      // A single point keeps its label above right, as in Arrivals Web
      const dy = stacked ? 4 : -13;
      const rect = (lx) => [lx - 4, p.y + dy - 12, lx + tw + 4, p.y + dy + 5];
      const right = stacked ? p.x + 14 : Math.min(width - tw - 12, p.x + 10);
      const left = p.x - 14 - tw;
      const lx = !stacked || free(rect(right)) || !free(rect(left)) ? right : left;
      p.label = { x: lx, dy, tw };
      taken.push(rect(lx));
    }
  }

  // The point where a request arrives; null if the place of its website is not known (yet)
  const pointFor = (req) => (state.targets ? points.find((p) => p.id === req.target) : points[0]) || null;

  // Another website, or all of them: everything on the page starts over with its data
  function pickTarget(id) {
    if (id === state.target) return;
    state.target = id;
    try { localStorage.setItem('arrivals-target', id); } catch { /* storage unavailable */ }
    el('targetPick').value = id;
    if (state.replay) {
      startReplay(state.replay.range.key, state.replay.range.key === 'sel' ? { from: state.replay.from, to: state.replay.to } : undefined);
      return;
    }
    resetView(Date.now());
    state.cursor = null;
    placeTargets();
    setStatus('live', 'Loading');
    updateFigures();
    renderLog();
    if (wake) wake();
  }

  function showTargets(data) {
    if (!data.targets) return;
    const key = JSON.stringify(data.targets);
    if (key !== state.targetsKey) {
      state.targetsKey = key;
      const first = !state.targets;
      state.targets = data.targets;
      const pick = el('targetPick');
      pick.innerHTML = '<option value="">All websites</option>' + data.targets.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('');
      pick.value = state.target;
      pick.hidden = data.targets.length < 2;
      if (!first) resize(); // the place of a website became known
    }
    showSources(data.sources || []);
  }

  // Connection of each source: a short summary in the header, details on click
  const SOURCE_STATE = {
    ok: 'connected', starting: 'connecting…', key: 'check the read key', blocked: 'blocked by the website',
    network: 'not reachable', server: 'website reports an error', answer: 'unexpected answer', update: 'update needed', storage: 'storage error'
  };
  function showSources(list) {
    const bad = list.filter((s) => s.state !== 'ok' && s.state !== 'starting');
    const starting = list.some((s) => s.state === 'starting');
    const btn = el('sourcesBtn');
    btn.hidden = list.length < 2 && !bad.length && !list.some((s) => s.gaps.length);
    if (btn.hidden) el('sourcesPanel').hidden = true;
    const text = bad.length === 1 ? `${bad[0].name}: ${SOURCE_STATE[bad[0].state] || bad[0].state}`
      : bad.length ? `${bad.length} of ${list.length} sources failing`
        : starting ? 'Sources connecting…' : `${list.length} source${list.length === 1 ? '' : 's'} ok`;
    if (btn.textContent !== text) btn.textContent = text;
    btn.className = bad.length ? 'is-offline' : starting ? '' : 'is-live';
    const day = (d) => new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    const html = list.map((s) => `<li><b>${esc(s.name)}</b><span class="${s.state === 'ok' ? 'ok' : s.state === 'starting' ? 'muted' : 'blocked'}"><i class="dot"></i> ${esc(SOURCE_STATE[s.state] || s.state)}</span>` +
      `<span class="muted">${s.version ? 'Arrivals Web ' + esc(s.version) + ' · ' : ''}${s.lastSuccess
        ? 'last contact ' + new Date(s.lastSuccess).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' })
        : 'no contact since the server started'}</span>` +
      (s.message ? `<span>${esc(s.message)}</span>` : '') +
      s.gaps.map((g) => `<span class="attack">Requests may be missing from ${esc(day(g.from))} to ${esc(day(g.to))}: the server was away longer than the website keeps its data</span>`).join('') + '</li>').join('');
    const out = el('sourcesList');
    if (out.dataset.html !== html) { out.dataset.html = html; out.innerHTML = html; }
  }

  // Redraws after zoom or pan. With keepArcs (pan only) connections in flight move along with the map.
  function applyView(keepArcs, zooming) {
    const old = origin;
    const { k } = state.view;
    if (k === 1) { state.view.x = 0; state.view.y = 0; }
    // Zoomed in, one finger moves the map; at full view it scrolls the page
    canvas.style.touchAction = k > 1 ? 'none' : 'pan-y';
    state.view.x = Math.max(-width * k / 2, Math.min(width * k / 2, state.view.x));
    state.view.y = Math.max(-height * k / 2, Math.min(height * k / 2, state.view.y));
    buildProjection();
    placeTargets();
    drawBackground(zooming);
    for (const s of state.sources.values()) [s.x, s.y] = projection([s.lon, s.lat]);
    if (keepArcs) {
      const shift = [origin[0] - old[0], origin[1] - old[1]];
      for (const a of state.arcs) {
        a.sx += shift[0]; a.tx += shift[0]; a.cx += shift[0];
        a.sy += shift[1]; a.ty += shift[1]; a.cy += shift[1];
      }
      for (const r of state.impacts) { r.x += shift[0]; r.y += shift[1]; }
    } else {
      state.arcs = [];
      state.impacts = [];
    }
  }

  function zoomBy(factor, at) {
    const v = state.view;
    const k = Math.max(1, Math.min(MAX_ZOOM, v.k * factor));
    const f = k / v.k;
    const [mx, my] = at || [width / 2, height / 2];
    v.x = (width / 2 + v.x - mx) * f + mx - width / 2;
    v.y = (height / 2 + v.y - my) * f + my - height / 2;
    v.k = k;
    applyView(false, true);
  }

  // Puts the website in the middle and keeps the zoom. Several websites: the middle between them,
  // zoomed out as far as needed to see them all. Already there: back to the whole world.
  function centerView() {
    const v = state.view;
    const shown = state.targets
      ? state.targets.filter((t) => t.lat != null && (!state.target || t.id === state.target))
      : [state.server];
    // Places relative to the middle of the canvas, at zoom 1 and without moving the map
    const at = shown.map((t) => projection([t.lon, t.lat]))
      .map(([x, y]) => [(x - width / 2 - v.x) / v.k, (y - height / 2 - v.y) / v.k]);
    let next = { k: 1, x: 0, y: 0 };
    if (at.length) {
      const [x0, x1] = d3.extent(at, (p) => p[0]), [y0, y1] = d3.extent(at, (p) => p[1]);
      const fit = Math.min(width * 0.8 / Math.max(x1 - x0, 1), height * 0.8 / Math.max(y1 - y0, 1));
      const k = Math.max(1, Math.min(fit, Math.max(CENTER_ZOOM, v.k)));
      const goal = { k, x: -(x0 + x1) / 2 * k, y: -(y0 + y1) / 2 * k };
      const there = Math.abs(goal.k - v.k) < 0.001 && Math.hypot(goal.x - v.x, goal.y - v.y) < 2;
      if (!there) next = goal;
    }
    state.view = next;
    applyView();
  }

  // The finer map is a file of its own, loaded the first time somebody zooms in. Where drawing it
  // takes too long, the simple one is shown while zooming and the finer one right after.
  let detailScript = null, detailCost = 0, detailTimer = 0;
  function worldMap(moving) {
    clearTimeout(detailTimer);
    if (state.view.k < DETAIL_ZOOM) return window.WORLD;
    if (window.WORLD_DETAIL) {
      if (!moving || detailCost < 30) return window.WORLD_DETAIL;
      detailTimer = setTimeout(drawBackground, 150);
      return window.WORLD;
    }
    if (!detailScript) {
      detailScript = document.createElement('script');
      detailScript.src = DETAIL_URL;
      detailScript.onload = () => drawBackground();
      detailScript.onerror = () => { detailScript.remove(); detailScript = null; }; // next zoom tries again
      document.head.append(detailScript);
    }
    return window.WORLD;
  }

  function drawBackground(moving) {
    const started = performance.now();
    const world = worldMap(moving === true);
    // Only what is visible, or drawing gets slow when zoomed in
    projection.clipExtent([[-20, -20], [width + 20, height + 20]]);
    background = document.createElement('canvas');
    background.width = width * dpr;
    background.height = height * dpr;
    const g = background.getContext('2d');
    g.scale(dpr, dpr);
    const path = d3.geoPath(projection, g);
    const land = { type: 'MultiPolygon', coordinates: world.land };

    g.fillStyle = MAP.ocean;
    g.fillRect(0, 0, width, height);

    g.beginPath();
    path(d3.geoGraticule().step([30, 30])());
    g.strokeStyle = MAP.grid;
    g.lineWidth = 0.7;
    g.stroke();

    g.beginPath();
    path(land);
    g.fillStyle = MAP.land;
    g.fill();

    // Fine dot texture on land, drawn as a repeating pattern inside the land shapes
    const step = Math.max(3, Math.min(5, width / 360));
    const tile = document.createElement('canvas');
    tile.width = tile.height = Math.round(step * dpr);
    const tg = tile.getContext('2d');
    tg.fillStyle = MAP.texture;
    tg.fillRect(0, 0, Math.max(1, Math.round(0.8 * dpr)), Math.max(1, Math.round(0.8 * dpr)));
    const pattern = g.createPattern(tile, 'repeat');
    pattern.setTransform(new DOMMatrix().scale(1 / dpr));
    g.fillStyle = pattern;
    g.fill();

    g.beginPath();
    path({ type: 'MultiLineString', coordinates: world.borders });
    g.strokeStyle = MAP.border;
    g.lineWidth = 0.6;
    g.stroke();
    if (world === window.WORLD_DETAIL) detailCost = performance.now() - started;
  }

  // ------------------------------------------------------------ Incoming requests

  function addRequest(req, { count = true, animate = true } = {}) {
    if (count) {
      const t = state.totals;
      const w = req.w || 1; // sampled replay data: one request stands for w requests
      t.total += w;
      t.byCategory[req.category] = (t.byCategory[req.category] || 0) + w;
      if (req.cc) t.byCountry[req.cc] = (t.byCountry[req.cc] || 0) + w;
      if (isHostile(req)) state.attackLog.push([req.ts, req.cc]);
      countPath(req, w);
      tickRate();
      state.perSecond[59] += w;
      state.log.push(req);
      if (state.log.length > LOG_KEEP * 1.5) trimLog();
      state.logDirty = true;
    }
    if (!animate || !projection || req.lat == null || !matches(req)) return;

    const p = projection([req.lon, req.lat]);
    if (!p || !isFinite(p[0])) return;

    const key = Math.round(req.lon * 2) + ',' + Math.round(req.lat * 2);
    const src = state.sources.get(key) ||
      { lon: req.lon, lat: req.lat, x: p[0], y: p[1], count: 0, blocked: 0, category: 'ok', cc: req.cc };
    src.count++;
    if (isHostile(req)) src.blocked++;
    src.last = performance.now();
    src.place = [req.city, req.cc].filter(Boolean).join(', ');
    if (severity(req.category) >= severity(src.category)) src.category = req.category;
    state.sources.set(key, src);

    if (state.paused) return;
    const [sx, sy] = p;
    const end = pointFor(req);
    if (!end) return;
    const { x: tx, y: ty } = end;
    const dist = Math.hypot(tx - sx, ty - sy);
    if (dist < 4) return;
    state.arcs.push({
      sx, sy, tx, ty, dist,
      cx: (sx + tx) / 2,
      cy: (sy + ty) / 2 - Math.min(dist * 0.32, height * 0.24),
      start: performance.now(),
      duration: 1700 + Math.random() * 1600,
      category: req.category,
      hostile: isHostile(req),
      req
    });
    if (state.arcs.length > MAX_ARCS) state.arcs.splice(0, state.arcs.length - MAX_ARCS);
    if (isHostile(req)) {
      state.impacts.push({ x: sx, y: sy, start: performance.now(), duration: 700, r0: 2, r1: 9, category: req.category, req });
    }
  }

  // Attack sources and the heavy arc style: suspicious requests, whether answered or blocked.
  // Data from before version 1.9 has no "hostile" field; there every attack and block counts.
  const isHostile = (req) => req.hostile ?? (req.category === 'attack' || req.category === 'blocked');

  function severity(category) {
    return ['ok', 'client', 'error', 'attack', 'blocked'].indexOf(category);
  }

  function tickRate() {
    const now = Math.floor(Date.now() / 1000);
    const steps = Math.min(now - state.currentSecond, 60);
    for (let i = 0; i < steps; i++) { state.perSecond.shift(); state.perSecond.push(0); }
    state.currentSecond = now;
  }

  // ------------------------------------------------------------ Animation

  let lastFrame = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    const delta = now - lastFrame;
    lastFrame = now;
    if (!background) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    if (state.drag) {
      // While dragging, move the finished picture; it is redrawn properly on release
      ctx.fillStyle = MAP.ocean;
      ctx.fillRect(0, 0, width, height);
      ctx.translate(state.drag.dx, state.drag.dy);
    }
    ctx.drawImage(background, 0, 0, width, height);

    // Source locations, fading out over a few minutes
    for (const [key, s] of state.sources) {
      const age = (now - s.last) / SOURCE_FADE_MS;
      if (age > 1) { state.sources.delete(key); continue; }
      if (state.hidden.has(s.category) || (state.filter.cc && s.cc !== state.filter.cc)) continue;
      ctx.globalAlpha = 0.85 * (1 - age);
      ctx.fillStyle = CATEGORIES[s.category].color;
      ctx.beginPath();
      ctx.arc(s.x, s.y, Math.min(1.8 + Math.log2(s.count) * 0.6, 4.5), 0, Math.PI * 2);
      ctx.fill();
    }

    // Connections: faint full path with a short bright head travelling along it.
    // Attacks and blocked requests are drawn heavier and leave a ring where they hit the server.
    ctx.lineCap = 'round';
    const active = [];
    for (const a of state.arcs) {
      if (state.paused) a.start += delta;
      const p = (now - a.start) / a.duration;
      if (p > 1) {
        if (a.hostile && matches(a.req)) {
          state.impacts.push({ x: a.tx, y: a.ty, start: now, duration: 900, r0: 6, r1: 22, category: a.category, req: a.req });
        }
        continue;
      }
      active.push(a);
      if (!matches(a.req)) continue;
      const hostile = a.hostile;
      const style = hostile ? ARC_STYLE.hostile : a.category === 'ok' ? ARC_STYLE.normal : ARC_STYLE.notice;
      const color = CATEGORIES[a.category].color;
      ctx.strokeStyle = color;
      ctx.fillStyle = color;

      ctx.globalAlpha = style.path;
      ctx.lineWidth = style.pathWidth;
      ctx.beginPath();
      ctx.moveTo(a.sx, a.sy);
      ctx.quadraticCurveTo(a.cx, a.cy, a.tx, a.ty);
      ctx.stroke();

      const length = Math.min(0.32, (hostile ? 34 : 27) / Math.max(1, a.dist));
      ctx.lineWidth = style.trail;
      for (let j = 0; j < 12; j++) {
        const t0 = Math.max(0, p - length + (j * length) / 12);
        const t1 = Math.max(0, p - length + ((j + 1) * length) / 12);
        ctx.globalAlpha = (0.12 + 0.86 * (j / 11)) * style.alpha;
        ctx.beginPath();
        ctx.moveTo(...pointOn(a, t0));
        ctx.lineTo(...pointOn(a, t1));
        ctx.stroke();
      }
      ctx.globalAlpha = style.alpha;
      ctx.beginPath();
      ctx.arc(...pointOn(a, p), style.head, 0, Math.PI * 2);
      ctx.fill();
    }
    state.arcs = active;

    // Rings: where an attack starts and where it hits the server
    const rings = [];
    for (const r of state.impacts) {
      if (state.paused) r.start += delta;
      const t = (now - r.start) / r.duration;
      if (t > 1) continue;
      rings.push(r);
      if (t < 0 || (r.req ? !matches(r.req) : state.hidden.has(r.category))) continue;
      ctx.globalAlpha = 0.8 * (1 - t);
      ctx.strokeStyle = CATEGORIES[r.category].color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r0 + (r.r1 - r.r0) * t, 0, Math.PI * 2);
      ctx.stroke();
    }
    state.impacts = rings.slice(-120);

    ctx.globalAlpha = 1;
    points.forEach(drawTarget);
  }

  function pointOn(a, t) {
    const u = 1 - t;
    return [u * u * a.sx + 2 * u * t * a.cx + t * t * a.tx, u * u * a.sy + 2 * u * t * a.cy + t * t * a.ty];
  }

  const LABEL_FONT = '500 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

  function drawTarget({ x, y, name, label }) {
    ctx.fillStyle = MAP.ocean;
    ctx.strokeStyle = MAP.label;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(x, y, 5.7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = MAP.label;
    ctx.beginPath();
    ctx.arc(x, y, 2.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.font = LABEL_FONT;
    const ly = y + label.dy;
    ctx.fillStyle = '#101315';
    ctx.fillRect(label.x - 4, ly - 12, label.tw + 8, 17);
    ctx.fillStyle = MAP.label;
    ctx.fillText(name, label.x, ly);
  }

  // ------------------------------------------------------------ Figures and tables

  function updateFigures() {
    tickRate();
    const t = state.totals;
    if (state.replay) {
      el('rateLabel').textContent = 'Requests · last hour';
      el('sparkLabel').textContent = 'Requests per hour in this period';
      el('rate').textContent = fmt(replayLastHour());
    } else {
      const last10 = state.perSecond.slice(49, 59).reduce((a, b) => a + b, 0) / 10;
      el('rateLabel').textContent = 'Requests / sec';
      el('sparkLabel').textContent = 'Last 60 seconds';
      el('rate').textContent = last10 < 10 ? last10.toFixed(1) : Math.round(last10);
    }
    el('total').textContent = fmt(t.total);
    el('totalLabel').textContent = state.replay ? 'Total in replay' : 'Total today';
    el('countriesWhen').textContent = state.replay ? 'in replay' : 'today';
    el('attacks').textContent = fmt(t.byCategory.attack);
    el('blocked').textContent = fmt(t.byCategory.blocked);
    el('since').textContent = state.replay
      ? 'Replay totals since ' + new Date(t.since).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
      : 'Totals since ' + new Date(t.since).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' });

    renderRanking(el('countries'), Object.entries(t.byCountry));
    renderPaths();
    renderStorage();
    // The log keeps 24 hours; the list counts the chosen period
    const now = clock();
    const keep = now - ATTACK_WINDOWS['24h'].ms;
    if (state.attackLog.length && state.attackLog[0][0] < keep) state.attackLog = state.attackLog.filter(([ts]) => ts >= keep);
    const cutoff = now - ATTACK_WINDOWS[state.attackWindow].ms;
    const attackers = {};
    for (const [ts, cc] of state.attackLog) if (cc && ts >= cutoff) attackers[cc] = (attackers[cc] || 0) + 1;
    renderRanking(el('attackers'), Object.entries(attackers));
    drawSparkline();
  }

  // Country lists; a click shows only that country
  function renderRanking(list, entries) {
    const top = entries.sort((a, b) => b[1] - a[1]).slice(0, 5);
    if (!top.length) { list.innerHTML = '<li><span class="empty">No data yet</span></li>'; return; }
    const max = top[0][1];
    list.innerHTML = top.map(([cc, n]) =>
      `<li data-cc="${esc(cc)}" tabindex="0" title="Show only ${esc(countryName(cc))}"${cc === state.filter.cc ? ' class="on"' : ''}>` +
      `<span class="cc">${esc(cc)}</span><span>${esc(countryName(cc))}</span>` +
      `<span class="count">${fmt(n)}</span><span class="meter"><div></div></span></li>`
    ).join('');
    // Widths set through the DOM: the site's Content-Security-Policy blocks inline style attributes
    list.querySelectorAll('.meter div').forEach((bar, i) => { bar.style.width = (top[i][1] / max) * 100 + '%'; });
  }

  // Top paths today (or in the replay); a click searches the log for that path
  function renderPaths() {
    const list = el('paths');
    const top = [...state.paths[state.pathKind]].sort((a, b) => b[1] - a[1]).slice(0, 6);
    const key = state.pathKind + top.map(([p, n]) => p + n).join('|') + '\n' + state.filter.path;
    if (list.dataset.key === key) return; // unchanged: keep the list, so a click is not lost
    list.dataset.key = key;
    list.classList.toggle('hostile', state.pathKind === 'suspicious');
    if (!top.length) { list.innerHTML = '<li><span class="empty">No data yet</span></li>'; return; }
    const max = top[0][1];
    list.innerHTML = top.map(([path, n]) =>
      `<li data-path="${esc(path)}" tabindex="0" title="Show only ${esc(path)}"${path === state.filter.path ? ' class="on"' : ''}>` +
      `<span class="path">${esc(path)}</span><span class="count">${fmt(n)}</span><span class="meter"><div></div></span></li>`
    ).join('');
    list.querySelectorAll('.meter div').forEach((bar, i) => { bar.style.width = (top[i][1] / max) * 100 + '%'; });
  }

  function renderStorage() {
    const s = state.storage;
    const out = el('storage');
    out.hidden = !s || !!state.demo;
    if (out.hidden) return;
    out.textContent = `Storage ${bytes(s.total)}: ${s.days} day${s.days === 1 ? '' : 's'} of requests` +
      (s.geoip ? ` (${bytes(s.events)}), location database (${bytes(s.geoip)})` : '');
  }

  function drawSparkline() {
    const c = el('spark');
    const w = c.clientWidth * dpr, h = c.clientHeight * dpr;
    if (!w) return;
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    if (state.replay) return drawReplayBars(g, w, h);
    const data = state.perSecond.slice(0, 59);
    const max = Math.max(4, ...data);
    g.strokeStyle = '#8c989f';
    g.lineWidth = 2 * dpr;
    g.beginPath();
    data.forEach((v, i) => {
      const x = (i / (data.length - 1)) * w;
      const y = h - 2 * dpr - (v / max) * (h - 6 * dpr);
      i ? g.lineTo(x, y) : g.moveTo(x, y);
    });
    g.stroke();
  }

  // Replay: one bar per hour; the part already played is drawn brighter
  function drawReplayBars(g, w, h) {
    const r = state.replay;
    const max = Math.sqrt(Math.max(1, ...r.buckets));
    const bw = w / r.buckets.length;
    const played = (r.virtual - r.from) / (r.to - r.from);
    g.fillStyle = '#8c989f';
    r.buckets.forEach((v, i) => {
      g.globalAlpha = (i + 1) / r.buckets.length <= played ? 1 : 0.3;
      const bh = Math.max(1, (Math.sqrt(v) / max) * (h - 2));
      g.fillRect(i * bw, h - bh, Math.max(1, bw - dpr), bh);
    });
    g.globalAlpha = 1;
  }

  function renderLog() {
    if (!state.logDirty) return;
    state.logDirty = false;
    const filtered = filtering();
    const found = filtered ? state.log.filter(matches) : state.log;
    const rows = found.slice(filtered ? -LOG_FILTERED : -LOG_SIZE).reverse();
    const fkey = filterKey();
    const scope = state.finding && state.finding === fkey ? ' · loading the last 24 hours…'
      : fkey && state.found.has(fkey) && !state.replay ? ' · includes the last 24 hours' : '';
    el('logcount').textContent = filtered
      ? `${fmt(found.length)} found${found.length > rows.length ? ` · newest ${rows.length} shown` : ''}${scope}`
      : `Latest ${rows.length}`;
    // Weekday in the time column for replays over more than a day, and when the log holds requests
    // from before today (loaded for a filter)
    const today = new Date().setHours(0, 0, 0, 0);
    const days = (!!state.replay && state.replay.to - state.replay.from > DAY_MS)
      || (!state.replay && rows.some((r) => r.ts < today));
    document.querySelector('.log').classList.toggle('days', days); // wider time column for the weekday
    const sites = severalTargets() && !state.target; // name of the website in front of the path
    document.querySelector('.log').classList.toggle('sites', sites);
    el('logs').innerHTML = rows.map((r) =>
      `<tr><td>${days
        ? new Date(r.ts).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' })
        : new Date(r.ts).toLocaleTimeString('en-GB')}</td>` +
      `<td${r.cc ? ` data-cc="${esc(r.cc)}" class="pick" title="Show only ${esc(countryName(r.cc))}"` : ''}>${esc(r.city || countryName(r.cc))} <span class="muted">· ${esc(r.cc || '–')}</span></td>` +
      `<td>${esc(r.ip)}</td><td>${esc(r.method)}</td><td data-path="${esc(r.path)}" class="pick" title="Show only this path">${sites && r.target ? `<span class="site" data-target="${esc(r.target)}" title="Show only ${esc(targetName(r.target))}">${esc(targetName(r.target))}</span>` : ''}${esc(r.path)}</td>` +
      `<td class="${r.category}"><i class="dot"></i>${r.status || '–'}<span class="label"> ${CATEGORIES[r.category].label}</span></td></tr>`
    ).join('') || `<tr><td colspan="6">${filtered && state.log.length ? 'No request matches the filter' : 'No requests yet'}</td></tr>`;
  }

  // ------------------------------------------------------------ Data source

  function setStatus(kind, text) {
    const s = el('status');
    s.className = 'status is-' + kind;
    s.textContent = text;
  }

  function init(data) {
    state.server = data.server;
    el('serverName').textContent = data.server.name;
    if (data.stats) state.totals = JSON.parse(JSON.stringify(data.stats));
    if (data.paths) {
      state.paths.requested = new Map(data.paths.requested || []);
      state.paths.suspicious = new Map(data.paths.suspicious || []);
    }
    if (data.storage) state.storage = data.storage;
    resize();
    const recent = data.recent || [];
    if (data.attacks) {
      state.attackLog = data.attacks.slice();
    } else {
      for (const r of recent) {
        if (isHostile(r)) state.attackLog.push([r.ts, r.cc]);
      }
    }
    state.log = recent.slice(-LOG_KEEP);
    state.logDirty = true;
    restartFind();
    const epoch = state.epoch;
    recent.slice(-20).forEach((r, i) => setTimeout(() => { if (state.epoch === epoch) addRequest(r, { count: false }); }, i * 80));
    updateFigures();
    renderLog();
    findOlder(); // a filter may still be active
  }

  // Polls api.php every few seconds; the cursor marks how far the log has been read.
  // A missing login stops polling, other errors wait longer each time (3 s up to 5 min), and a
  // tab in the background does not poll at all. This keeps failed logins from piling up on the
  // web host, which may block the address after too many of them.
  let retryMs = POLL_MS, hiddenSince = 0, wake = null;
  const sleep = (ms) => new Promise((r) => { const t = setTimeout(r, ms); wake = () => { clearTimeout(t); r(); }; });

  function loginExpired() {
    state.stopped = true;
    setStatus('offline', 'Signed out');
    el('notice').hidden = false;
    el('noticeText').textContent = 'The login is no longer valid, so the map has stopped asking the server for data. Reload the page to sign in again.';
    const btn = el('geoipBtn');
    btn.textContent = 'Reload';
    btn.disabled = false;
    btn.onclick = () => location.reload();
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenSince = Date.now(); return; }
    // Back after a longer break: load the current totals again instead of a large backlog
    if (hiddenSince && Date.now() - hiddenSince > 60000 && !state.replay) {
      resetView(Date.now());
      state.cursor = null;
    }
    hiddenSince = 0;
    if (wake) wake();
  });

  async function poll() {
    while (!state.stopped) {
      if (state.replay || document.hidden) { await sleep(state.replay ? 500 : 60000); continue; }
      const { cursor, epoch } = state;
      try {
        const res = await fetch('api.php' + (cursor ? '?cursor=' + encodeURIComponent(cursor) + targetQuery() : targetQuery().replace('&', '?')),
          { credentials: 'same-origin', cache: 'no-store' });
        if (res.status === 401) { loginExpired(); return; }
        if (res.status === 429) {
          // Blocked after too many failed logins: wait as long as the server says
          const wait = Math.max(60, Number(res.headers.get('Retry-After')) || 900);
          setStatus('offline', 'Blocked after failed logins · retry in ' + Math.ceil(wait / 60) + ' min');
          await sleep(wait * 1000);
          continue;
        }
        if (res.status === 400 && state.target && state.epoch === epoch) {
          pickTarget(''); // the remembered website no longer exists
          continue;
        }
        if (!res.ok) throw new Error(res.status);
        const data = await res.json();
        retryMs = POLL_MS;
        // Meanwhile a replay started, the view was loaded again or another website was chosen
        if (state.replay || state.cursor !== cursor || state.epoch !== epoch) continue;
        if (cursor && data.cursor.slice(0, 10) !== cursor.slice(0, 10)) {
          // A new day began: load today's totals again so the figures start from zero
          resetView(Date.now());
          state.cursor = null;
          continue;
        }
        const outdated = data.geoip.ok && data.geoip.ageDays > 45;
        el('notice').hidden = data.geoip.ok && !outdated;
        el('noticeText').textContent = outdated
          ? `The location database is ${data.geoip.ageDays} days old. A new version is published every month.`
          : 'The location database is missing, so requests cannot be placed on the map yet.';
        showTargets(data);
        if (!cursor) {
          init({ server: data.server, stats: data.stats, recent: data.events, attacks: data.attacks, paths: data.paths, storage: data.storage });
          showHashNotice(data.passwordHashLine);
          showHints(data.securityHints);
        } else {
          const batch = data.events;
          // Spread the batch over the polling interval so it does not arrive as one block
          batch.forEach((r, i) => setTimeout(() => { if (!state.replay && state.epoch === epoch) addRequest(r); }, (i / batch.length) * POLL_MS));
        }
        state.cursor = data.cursor;
        setStatus('live', 'Live');
      } catch (err) {
        retryMs = Math.min(retryMs * 2, RETRY_MAX_MS);
        setStatus('offline', 'Offline · retry in ' + (retryMs < 60000 ? Math.round(retryMs / 1000) + ' s' : Math.round(retryMs / 60000) + ' min'));
        await sleep(retryMs);
        continue;
      }
      await sleep(POLL_MS);
    }
  }

  // Password still in plain text on the server: show the hashed line to paste into config.php.
  // "Later" hides it for this browser session only.
  function showHashNotice(line) {
    let later = false;
    try { later = sessionStorage.getItem('arrivals-hash-later') === '1'; } catch { /* storage unavailable */ }
    el('hashNotice').hidden = !line || later;
    if (!line) return;
    el('hashLine').textContent = line;
    el('hashCopy').onclick = async () => {
      try { await navigator.clipboard.writeText(line); el('hashCopy').textContent = 'Copied'; } catch { el('hashCopy').textContent = 'Select and copy by hand'; }
    };
    el('hashHide').onclick = () => {
      el('hashNotice').hidden = true;
      try { sessionStorage.setItem('arrivals-hash-later', '1'); } catch { /* storage unavailable */ }
    };
  }

  // Security suggestions from the server, e.g. to move recorded data out of the web root
  // "Later" hides them for this browser session; "Don't show again" is saved on the server, so the
  // hint stays hidden in every browser until its text changes (e.g. after moving to another host).
  function showHints(hints) {
    const text = hints && hints.length ? hints[0] : '';
    let later = false;
    try { later = sessionStorage.getItem('arrivals-hints-later') === '1'; } catch { /* storage unavailable */ }
    el('hintNotice').hidden = !text || later;
    if (!text) return;
    el('hintText').textContent = text;
    el('hintHide').onclick = () => {
      el('hintNotice').hidden = true;
      try { sessionStorage.setItem('arrivals-hints-later', '1'); } catch { /* storage unavailable */ }
    };
    el('hintNever').onclick = async () => {
      el('hintNever').disabled = true;
      try {
        const res = await fetch('api.php?action=hide-hint', {
          method: 'POST', credentials: 'same-origin',
          headers: { 'X-Arrivals': 'action', 'Content-Type': 'application/json' },
          body: JSON.stringify({ text }),
        });
        if (!(await res.json()).ok) throw new Error('not saved');
        el('hintNotice').hidden = true;
      } catch {
        el('hintNever').disabled = false;
        el('hintText').textContent = text + ' (Could not save this choice. The data folder may not be writable.)';
      }
    };
  }

  async function downloadGeoip() {
    const btn = el('geoipBtn');
    btn.disabled = true;
    btn.textContent = 'Downloading, this takes a minute…';
    try {
      // The header marks the request as coming from the map; the server refuses the action without it
      const res = await fetch('api.php?action=geoip', { method: 'POST', credentials: 'same-origin', headers: { 'X-Arrivals': 'action' } });
      const text = await res.text();
      let data;
      try { data = JSON.parse(text); } catch {
        throw new Error(`Server answered with HTTP ${res.status}. The download may have hit the PHP time limit.`);
      }
      if (!data.ok) throw new Error(data.error);
      location.reload();
    } catch (err) {
      btn.disabled = false;
      btn.textContent = 'Try again';
      el('noticeText').textContent = 'Download failed: ' + err.message +
        ' You can also upload the database by hand, see the setup guide.';
    }
  }

  const demoAttacks = () => window.ArrivalsDemo.history(24, 2500)
    .filter(isHostile).map((r) => [r.ts, r.cc]);

  function startLocalDemo() {
    const q = new URLSearchParams(location.search);
    init({
      server: { name: q.get('name') || 'web01', lat: Number(q.get('lat')) || 50.11, lon: Number(q.get('lon')) || 8.68 },
      stats: { total: 0, byCategory: {}, byCountry: {}, since: Date.now() },
      // Simulated attacks of the last 24 hours, so the attack sources are filled from the start
      attacks: demoAttacks()
    });
    setStatus('demo', 'Demo');
    el('footState').textContent = 'Simulated traffic · No server connected';
    state.demo = true;
    window.ArrivalsDemo.start((r) => {
      if (!state.replay) addRequest({ ...r, ip: r.ip.replace(/\.\d+$/, '.x') });
    });
  }

  // ------------------------------------------------------------ Replay
  //
  // A replay covers a period of up to 7 days. The server first sends an overview (stored days and
  // requests per hour), then the requests one day at a time while the replay runs.

  const DAY_MS = 86400000;
  const HOUR_MS = 3600000;

  // The log starts over: nothing is completed yet, and answers still on their way no longer count
  function restartFind() {
    state.epoch++;
    state.found = new Set();
    state.finding = '';
  }

  function resetView(since) {
    restartFind();
    state.totals = { total: 0, byCategory: {}, byCountry: {}, since };
    state.attackLog = [];
    state.sources.clear();
    state.arcs = [];
    state.impacts = [];
    state.log = [];
    state.logDirty = true;
    state.paths = { requested: new Map(), suspicious: new Map() };
    state.perSecond.fill(0);
  }
  async function fetchJson(url) {
    const res = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
    if (res.status === 401) { loginExpired(); throw new Error('Login required'); }
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }

  let demoDays = null;
  const replaySource = {
    async summary() {
      if (!state.demo) return fetchJson('api.php?summary' + targetQuery());
      if (!demoDays) {
        demoDays = new Map();
        for (const e of window.ArrivalsDemo.history(24 * 7, 14000)) {
          const d = new Date(e.ts);
          const start = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
          const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
          if (!demoDays.has(date)) demoDays.set(date, { date, start, hours: new Array(25).fill(0), events: [] });
          const day = demoDays.get(date);
          day.hours[Math.floor((e.ts - start) / HOUR_MS)]++;
          day.events.push({ ...e, ip: e.ip.replace(/\.\d+$/, '.x') });
        }
      }
      const days = [...demoDays.values()].map(({ date, start, hours }) => ({ date, start, hours }));
      return { days: days.sort((x, y) => x.start - y.start), now: Date.now() };
    },
    async day(date) {
      if (!state.demo) return (await fetchJson('api.php?day=' + encodeURIComponent(date) + targetQuery())).events;
      return demoDays.get(date).events;
    }
  };

  // Periods to choose from: the last 24 hours, 3 days, 7 days, and each stored day
  function rangesFor(summary) {
    const now = summary.now;
    const first = summary.days.length ? summary.days[0].start : now - DAY_MS;
    const ranges = [
      { key: '24h', label: 'Last 24 hours', from: now - DAY_MS, to: now, speed: 720 },
      { key: '3d', label: 'Last 3 days', from: now - 3 * DAY_MS, to: now, speed: 2880 },
      { key: '7d', label: 'Last 7 days', from: now - 7 * DAY_MS, to: now, speed: 2880 }
    ];
    const days = summary.days.slice().reverse();
    days.forEach((d, i) => {
      const next = i > 0 ? days[i - 1].start : d.start + DAY_MS;
      ranges.push({
        key: 'day:' + d.date,
        label: new Date(d.start).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }),
        from: d.start, to: Math.min(next, now), speed: 720
      });
    });
    // Nothing is stored before the first day, so a period never starts earlier
    for (const r of ranges) r.from = Math.max(r.from, Math.min(first, r.to - HOUR_MS));
    return ranges;
  }

  // Speed for a period of this length: about two minutes per day
  const speedFor = (ms) => (ms <= 3 * HOUR_MS ? 60 : ms <= 8 * HOUR_MS ? 300 : ms <= 1.5 * DAY_MS ? 720 : 2880);
  const shortTime = (t) => new Date(t).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' });

  async function startReplay(key, custom) {
    const btn = el('replayBtn');
    btn.disabled = true;
    const target = state.target;
    let summary;
    try {
      summary = await replaySource.summary();
      if (state.target !== target) { // another website was chosen meanwhile
        if (!state.replay) btn.disabled = false;
        return;
      }
    } catch (err) {
      btn.disabled = false;
      setStatus('offline', 'Replay could not be loaded');
      return;
    }
    const ranges = rangesFor(summary);
    if (custom) state.customRange = { key: 'sel', label: 'Marked: ' + shortTime(custom.from) + ' – ' + shortTime(custom.to), ...custom, speed: speedFor(custom.to - custom.from) };
    if (state.customRange) ranges.unshift(state.customRange);
    const range = ranges.find((r) => r.key === key) || ranges.find((r) => r.key === '24h') || ranges[0];

    const select = el('replayRange');
    select.innerHTML = ranges.map((r) => `<option value="${esc(r.key)}">${esc(r.label)}</option>`).join('');
    select.value = range.key;
    el('replaySpeed').value = String(range.speed);

    // Days that overlap the period, and requests per hour for the timeline
    const days = summary.days
      .map((d, i, list) => ({ ...d, end: i + 1 < list.length ? list[i + 1].start : d.start + DAY_MS }))
      .filter((d) => d.end > range.from && d.start < range.to)
      .map((d) => ({ date: d.date, start: d.start, end: d.end, hours: d.hours, events: null, loading: null }));
    const buckets = new Array(Math.max(1, Math.ceil((range.to - range.from) / HOUR_MS))).fill(0);
    for (const d of days) {
      d.hours.forEach((n, h) => {
        const i = Math.floor((d.start + h * HOUR_MS - range.from) / HOUR_MS);
        if (i >= 0 && i < buckets.length) buckets[i] += n;
      });
    }

    if (state.replay) { clearInterval(state.replay.timer); clearTimeout(state.replay.timer); }
    state.replay = {
      range, days, buckets, from: range.from, to: range.to, virtual: range.from,
      dayIdx: 0, index: 0, seeking: false,
      speed: Number(el('replaySpeed').value), lastTick: performance.now()
    };
    resetView(range.from);
    placeTargets();
    el('replayBar').hidden = false;
    document.body.classList.add('replaying');
    btn.hidden = true;
    btn.disabled = false;
    setStatus('replay', 'Replay');
    loadDay(0);
    loadDay(1);
    state.replay.timer = setInterval(replayTick, 50);
  }

  // Loads one day of the replay once and keeps only the requests inside the period
  function loadDay(i) {
    const r = state.replay;
    const day = r && r.days[i];
    if (!day) return Promise.resolve();
    if (!day.loading && !day.failed) {
      // Two more attempts after a failure (2 s and 6 s later), then the replay stops at this day and
      // says so, instead of showing the day as one without traffic
      const attempt = (n) => replaySource.day(day.date).catch((err) => {
        if (n >= 2 || state.stopped) throw err;
        return new Promise((res) => setTimeout(res, n ? 6000 : 2000)).then(() => attempt(n + 1));
      });
      day.loading = attempt(0)
        .then((events) => { day.events = events.filter((e) => e.ts >= r.from && e.ts <= r.to).sort((a, b) => a.ts - b.ts); })
        .catch(() => { day.failed = true; day.loading = null; });
    }
    return day.loading || Promise.resolve();
  }

  // Jumps to a point in time: loads that day if needed and starts counting from there
  async function seekReplay(t) {
    const r = state.replay;
    if (!r || !r.days.length) return;
    r.seeking = true;
    let i = r.days.findIndex((d) => t < d.end);
    if (i < 0) i = r.days.length - 1;
    await loadDay(i);
    if (state.replay !== r) return;
    if (!r.days[i].events) {
      // The day could not be loaded: stop there, the replay bar offers to try again
      r.dayIdx = i;
      r.index = 0;
      r.virtual = Math.max(r.days[i].start, r.from);
      r.seeking = false;
      return;
    }
    const events = r.days[i].events;
    let lo = 0, hi = events.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (events[mid].ts < t) lo = mid + 1; else hi = mid;
    }
    r.dayIdx = i;
    r.index = lo;
    r.virtual = t;
    r.lastTick = performance.now();
    resetView(t);
    loadDay(i + 1);
    r.seeking = false;
  }

  function replayTick() {
    const r = state.replay;
    const now = performance.now();
    const elapsed = now - r.lastTick;
    r.lastTick = now;
    if (r.seeking) { el('replayTime').textContent = 'Loading…'; drawTrack(); return; }

    let waiting = false, failedDay = null;
    let drawn = 0;
    for (;;) {
      const day = r.days[r.dayIdx];
      if (!day) break;
      if (!day.events) {
        // This day is still loading (or failed): hold the clock at its start until it is there
        if (day.failed) { failedDay = day; waiting = true; break; }
        loadDay(r.dayIdx);
        r.virtual = Math.min(r.virtual, Math.max(day.start, r.from));
        waiting = true;
        break;
      }
      if (r.index >= day.events.length) {
        if (r.virtual < day.end || r.dayIdx === r.days.length - 1) break;
        r.dayIdx++;
        r.index = 0;
        loadDay(r.dayIdx);
        loadDay(r.dayIdx + 1);
        continue;
      }
      const e = day.events[r.index];
      if (e.ts > r.virtual) break;
      r.index++;
      // At high speed every request is counted, but only some are drawn per tick
      addRequest(e, { animate: drawn++ < 120 });
    }
    if (!state.paused && !waiting) r.virtual = Math.min(r.to, r.virtual + elapsed * r.speed);

    el('replayRetry').hidden = !failedDay;
    el('replayTime').textContent = failedDay
      ? 'Could not load ' + new Date(failedDay.start).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
      : waiting ? 'Loading…' : new Date(r.virtual)
        .toLocaleString('en-GB', { weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    el('replayTime').classList.toggle('blocked', !!failedDay);
    el('replayLeft').textContent = formatLeft((r.to - r.virtual) / r.speed) + ' left';
    drawTrack();

    const last = r.days[r.days.length - 1];
    const done = !last || (r.dayIdx === r.days.length - 1 && last.events && r.index >= last.events.length);
    if (r.virtual >= r.to && done) {
      clearInterval(r.timer);
      el('replayTime').textContent = 'Finished';
      r.timer = setTimeout(stopReplay, 3000);
    }
  }

  // Timeline in the replay bar: requests per hour, the played part brighter, click to jump
  function drawTrack() {
    const r = state.replay;
    const c = el('replayTrack');
    const w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr);
    if (!w || !h) return;
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const g = c.getContext('2d');
    g.clearRect(0, 0, w, h);
    // Square-root scale so quiet days stay visible next to a very busy one
    const max = Math.sqrt(Math.max(1, ...r.buckets));
    const bw = w / r.buckets.length;
    const played = (r.virtual - r.from) / (r.to - r.from);
    r.buckets.forEach((v, i) => {
      g.fillStyle = (i + 1) / r.buckets.length <= played ? '#8c989f' : '#3a4046';
      const bh = Math.max(dpr, (Math.sqrt(v) / max) * (h - 4 * dpr));
      g.fillRect(i * bw, h - bh, Math.max(dpr, bw - (bw > 3 * dpr ? dpr : 0)), bh);
    });
    g.fillStyle = CATEGORIES.attack.color;
    g.fillRect(Math.min(w - 2 * dpr, played * w), 0, 2 * dpr, h);
    if (r.select && r.select.moved) {
      const x0 = ((Math.min(r.select.a, r.select.b) - r.from) / (r.to - r.from)) * w;
      const x1 = ((Math.max(r.select.a, r.select.b) - r.from) / (r.to - r.from)) * w;
      g.fillStyle = 'rgba(196, 203, 208, .18)';
      g.fillRect(x0, 0, x1 - x0, h);
      g.fillStyle = '#c4cbd0';
      g.fillRect(x0, 0, dpr, h);
      g.fillRect(Math.max(x0, x1 - dpr), 0, dpr, h);
    }
  }

  // Remaining real time of the replay, e.g. "1:45" or "2 h 10 min"
  function formatLeft(ms) {
    const sec = Math.max(0, Math.round(ms / 1000));
    if (sec >= 3600) return `${Math.floor(sec / 3600)} h ${Math.round((sec % 3600) / 60)} min`;
    return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  }

  function replayLastHour() {
    const r = state.replay;
    let count = 0;
    for (let d = r.dayIdx; d >= Math.max(0, r.dayIdx - 1); d--) {
      const events = r.days[d] && r.days[d].events;
      if (!events) continue;
      const from = d === r.dayIdx ? r.index - 1 : events.length - 1;
      for (let i = from; i >= 0 && events[i].ts > r.virtual - HOUR_MS; i--) count += events[i].w || 1;
    }
    return count;
  }

  function stopReplay() {
    if (!state.replay) return;
    clearInterval(state.replay.timer);
    clearTimeout(state.replay.timer);
    state.replay = null;
    state.customRange = null;
    el('replayBar').hidden = true;
    document.body.classList.remove('replaying');
    el('replayBtn').hidden = false;
    el('replayBtn').disabled = false;
    resetView(Date.now());
    if (state.demo) {
      state.attackLog = demoAttacks();
      setStatus('demo', 'Demo');
    } else {
      state.cursor = null; // the next poll loads today's totals again
      setStatus('live', 'Loading');
    }
    updateFigures();
  }

  // ------------------------------------------------------------ Controls

  // Resize grips: log height (or width on very wide screens), sidebar width, and the size of the
  // floating log in kiosk view. Values are kept per browser; a double-click restores the default.
  const SIZES = { logH: '--log-h', logW: '--log-w', sideW: '--side-w', klogW: '--klog-w', klogH: '--klog-h' };
  const WIDE = window.matchMedia('(min-aspect-ratio: 2/1) and (min-width: 1800px)');

  function setSize(name, px) {
    const layout = document.querySelector('.layout');
    if (px == null) layout.style.removeProperty(SIZES[name]);
    else layout.style.setProperty(SIZES[name], Math.round(px) + 'px');
  }

  function saveSize(name, px) {
    try {
      if (px == null) localStorage.removeItem('arrivals-size-' + name);
      else localStorage.setItem('arrivals-size-' + name, String(Math.round(px)));
    } catch { /* storage unavailable */ }
  }

  // Kiosk view: the legend sits beside the floating log, or above it if there is no room
  function placeLegend() {
    const log = document.querySelector('.log'), layout = document.querySelector('.layout');
    const legend = el('legend');
    const up = document.body.classList.contains('kiosk')
      && log.offsetLeft < 16 + legend.offsetWidth + 12;
    document.body.classList.toggle('legend-up', up);
    layout.style.setProperty('--legend-bottom', log.offsetHeight + 26 + 'px');
  }

  function initGrips() {
    for (const name of Object.keys(SIZES)) {
      try {
        const v = Number(localStorage.getItem('arrivals-size-' + name));
        if (v > 0) setSize(name, v);
      } catch { /* storage unavailable */ }
    }
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

    for (const grip of document.querySelectorAll('.grip')) {
      // Which sizes this grip changes in the current view
      const targets = () => {
        const kind = grip.dataset.grip;
        if (kind === 'side') return ['sideW'];
        if (kind === 'kiosk') return ['klogW', 'klogH'];
        return WIDE.matches ? ['logW'] : ['logH'];
      };
      grip.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        grip.setPointerCapture(e.pointerId);
        const layout = document.querySelector('.layout').getBoundingClientRect();
        const log = document.querySelector('.log').getBoundingClientRect();
        const side = document.querySelector('.side').getBoundingClientRect();
        const x0 = e.clientX, y0 = e.clientY;
        const names = targets();
        const values = {};
        grip.classList.add('active');
        document.body.classList.add('resizing');
        const move = (ev) => {
          const dx = ev.clientX - x0, dy = ev.clientY - y0;
          for (const name of names) {
            let v = 0;
            if (name === 'logH') v = clamp(log.height - dy, 120, layout.height - 200);
            if (name === 'logW') v = clamp(log.width - dx, 360, layout.width - side.width - 480);
            if (name === 'sideW') v = clamp(side.width - dx, 260, Math.min(600, layout.width * 0.4));
            if (name === 'klogW') v = clamp(log.width - dx, 360, layout.width - 32);
            if (name === 'klogH') v = clamp(log.height - dy, 160, layout.height - 32);
            values[name] = v;
            setSize(name, v);
          }
        };
        const up = () => {
          grip.removeEventListener('pointermove', move);
          grip.classList.remove('active');
          document.body.classList.remove('resizing');
          for (const name of names) if (values[name]) saveSize(name, values[name]);
        };
        grip.addEventListener('pointermove', move);
        grip.addEventListener('pointerup', up, { once: true });
        grip.addEventListener('pointercancel', up, { once: true });
      });
      grip.addEventListener('dblclick', () => {
        for (const name of targets()) { setSize(name, null); saveSize(name, null); }
      });
    }
  }

  function bindControls() {
    const pauseBtn = el('pauseBtn');
    pauseBtn.onclick = () => {
      state.paused = !state.paused;
      pauseBtn.textContent = state.paused ? 'Resume' : 'Pause';
    };
    el('fullBtn').onclick = () => {
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen().catch(() => {});
    };
    el('geoipBtn').onclick = downloadGeoip;
    el('replayBtn').onclick = () => startReplay('24h');
    el('replayRange').onchange = () => startReplay(el('replayRange').value);
    // Timeline: a click jumps to that time; dragging across it replays only the marked period
    const track = el('replayTrack');
    const timeAt = (e) => {
      const r = state.replay, rect = track.getBoundingClientRect();
      return r.from + Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)) * (r.to - r.from);
    };
    track.addEventListener('pointerdown', (e) => {
      if (!state.replay || e.button !== 0) return;
      try { track.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
      state.replay.select = { x0: e.clientX, a: timeAt(e), b: timeAt(e) };
    });
    track.addEventListener('pointermove', (e) => {
      const sel = state.replay && state.replay.select;
      if (!sel) return;
      sel.b = timeAt(e);
      sel.moved = sel.moved || Math.abs(e.clientX - sel.x0) > 5;
      drawTrack();
    });
    const endSelect = (e, cancel) => {
      const r = state.replay, sel = r && r.select;
      if (!sel) return;
      r.select = null;
      if (cancel) return drawTrack();
      if (!sel.moved) return seekReplay(sel.a);
      const from = Math.min(sel.a, sel.b), to = Math.max(sel.a, sel.b);
      if (to - from < 10 * 60 * 1000) return drawTrack(); // too short to replay
      startReplay('sel', { from, to });
    };
    track.addEventListener('pointerup', (e) => endSelect(e, false));
    track.addEventListener('pointercancel', (e) => endSelect(e, true));
    el('replayStop').onclick = stopReplay;
    el('replayRetry').onclick = () => {
      const r = state.replay;
      const day = r && r.days[r.dayIdx];
      if (day) { day.failed = false; loadDay(r.dayIdx); }
    };
    el('replaySpeed').onchange = () => {
      if (state.replay) state.replay.speed = Number(el('replaySpeed').value);
    };
    // Arrivals Server: website to show (?target=… in the address wins over the remembered choice)
    try { state.target = localStorage.getItem('arrivals-target') || ''; } catch { /* storage unavailable */ }
    const wanted = new URLSearchParams(location.search).get('target');
    if (wanted !== null) state.target = wanted;
    el('targetPick').onchange = () => pickTarget(el('targetPick').value);
    const panel = el('sourcesPanel'), sourcesBtn = el('sourcesBtn');
    const showPanel = (open) => { panel.hidden = !open; sourcesBtn.setAttribute('aria-expanded', String(open)); };
    sourcesBtn.onclick = () => showPanel(panel.hidden);
    document.addEventListener('click', (e) => { if (!panel.hidden && !panel.contains(e.target) && e.target !== sourcesBtn) showPanel(false); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) { showPanel(false); sourcesBtn.focus(); } });
    const windowSelect = el('attackWindow');
    try { const w = localStorage.getItem('arrivals-attack-window'); if (ATTACK_WINDOWS[w]) state.attackWindow = w; } catch { /* storage unavailable */ }
    windowSelect.value = state.attackWindow;
    windowSelect.onchange = () => {
      state.attackWindow = windowSelect.value;
      try { localStorage.setItem('arrivals-attack-window', state.attackWindow); } catch { /* storage unavailable */ }
      updateFigures();
    };
    el('zoomIn').onclick = () => zoomBy(1.5);
    el('zoomOut').onclick = () => zoomBy(1 / 1.5);
    el('zoomReset').onclick = centerView;

    // Drag to move the map, double-click to zoom in at that point. On touch screens two fingers
    // pinch to zoom; one finger moves the map once it is zoomed in, otherwise it scrolls the page.
    const pointers = new Map();
    let pinch = null;
    const local = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const pinchInfo = () => {
      const [a, b] = [...pointers.values()];
      return { dist: Math.hypot(a[0] - b[0], a[1] - b[1]), mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
    };
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      pointers.set(e.pointerId, local(e));
      try { canvas.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
      if (pointers.size === 2) {
        endDrag();
        pinch = pinchInfo();
        return;
      }
      state.drag = { x0: e.clientX, y0: e.clientY, dx: 0, dy: 0, touch: e.pointerType === 'touch', at: local(e) };
      canvas.classList.add('dragging');
      if (!state.drag.touch) el('tooltip').hidden = true;
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, local(e));
      if (pinch && pointers.size === 2) {
        // Collected and applied once per frame, like scrolling
        if (!pinch.pending) {
          pinch.pending = true;
          requestAnimationFrame(() => {
            if (!pinch) return;
            const now = pinchInfo();
            state.view.x += now.mid[0] - pinch.mid[0];
            state.view.y += now.mid[1] - pinch.mid[1];
            zoomBy(pinch.dist > 0 ? now.dist / pinch.dist : 1, now.mid);
            pinch = now;
          });
        }
        return;
      }
      if (!state.drag) return;
      state.drag.dx = e.clientX - state.drag.x0;
      state.drag.dy = e.clientY - state.drag.y0;
    });
    function endDrag() {
      const d = state.drag;
      if (!d) return;
      state.drag = null;
      canvas.classList.remove('dragging');
      if (Math.abs(d.dx) + Math.abs(d.dy) < 6) {
        // A tap shows the details of the nearest location, with a button to filter by its country;
        // a click with the mouse filters right away (a click on the selected country shows all again)
        if (d.touch) showTip(d.at, 24, true);
        else {
          const s = nearestSource(d.at, 12);
          if (s && s.cc) { setFilter({ cc: state.filter.cc === s.cc ? '' : s.cc }); updateFigures(); }
        }
        return;
      }
      state.view.x += d.dx;
      state.view.y += d.dy;
      applyView(true);
    }
    const lift = (e) => {
      pointers.delete(e.pointerId);
      if (pinch) { if (pointers.size < 2) pinch = null; return; }
      endDrag();
    };
    canvas.addEventListener('pointerup', lift);
    canvas.addEventListener('pointercancel', (e) => { if (state.drag) state.drag.dx = state.drag.dy = 0, state.drag.touch = false; lift(e); });
    canvas.addEventListener('dblclick', (e) => zoomBy(1.5, local(e)));
    // Dashboard or kiosk view; ?kiosk in the address wins over the remembered choice
    const setMode = (mode) => {
      document.body.classList.toggle('kiosk', mode === 'kiosk');
      el('modeDashboard').setAttribute('aria-pressed', String(mode !== 'kiosk'));
      el('modeKiosk').setAttribute('aria-pressed', String(mode === 'kiosk'));
      try { localStorage.setItem('arrivals-mode', mode); } catch { /* storage unavailable */ }
      requestAnimationFrame(resize);
    };
    el('modeDashboard').onclick = () => setMode('dashboard');
    el('modeKiosk').onclick = () => setMode('kiosk');
    let saved = null;
    try { saved = localStorage.getItem('arrivals-mode'); } catch { /* storage unavailable */ }
    if (new URLSearchParams(location.search).has('kiosk')) saved = 'kiosk';
    if (saved === 'kiosk') setMode('kiosk');

    // Scroll to zoom at the pointer; steps are collected and applied once per frame
    let wheelFactor = 1, wheelAt = null, wheelPending = false;
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      wheelAt = [e.clientX - rect.left, e.clientY - rect.top];
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      wheelFactor *= Math.exp(-delta * 0.0012);
      if (!wheelPending) {
        wheelPending = true;
        requestAnimationFrame(() => {
          wheelPending = false;
          const f = wheelFactor;
          wheelFactor = 1;
          if (Math.abs(f - 1) > 0.001) zoomBy(f, wheelAt);
        });
      }
    }, { passive: false });

    el('legend').addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const key = btn.dataset.key;
      state.hidden.has(key) ? state.hidden.delete(key) : state.hidden.add(key);
      btn.setAttribute('aria-pressed', String(!state.hidden.has(key)));
      setFilter({});
    });

    // Search, country chip and "Clear filters"
    let searchTimer;
    el('search').addEventListener('input', (e) => {
      clearTimeout(searchTimer);
      const q = e.target.value.trim().toLowerCase();
      searchTimer = setTimeout(() => setFilter({ q }), 150);
    });
    el('search').addEventListener('keydown', (e) => { if (e.key === 'Escape') setFilter({ q: '' }); });
    el('ccChip').onclick = () => { setFilter({ cc: '' }); updateFigures(); };
    el('pathChip').onclick = () => { setFilter({ path: '' }); updateFigures(); };
    el('clearFilters').onclick = () => setFilter({ all: true });

    // A country or path in the lists or the log shows only that country or path (a second click
    // shows all again)
    const pick = (e) => {
      const item = e.target.closest('[data-target], [data-cc], [data-path]');
      if (!item) return;
      if (item.dataset.target !== undefined) { pickTarget(item.dataset.target); return; }
      if (item.dataset.cc !== undefined) setFilter({ cc: state.filter.cc === item.dataset.cc ? '' : item.dataset.cc });
      else setFilter({ path: state.filter.path === item.dataset.path ? '' : item.dataset.path });
      updateFigures();
    };
    for (const id of ['countries', 'attackers', 'paths', 'logs']) {
      el(id).addEventListener('click', pick);
      el(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') pick(e); });
    }
    const kind = el('pathKind');
    try { if (localStorage.getItem('arrivals-path-kind') === 'suspicious') state.pathKind = 'suspicious'; } catch { /* storage unavailable */ }
    kind.value = state.pathKind;
    kind.onchange = () => {
      state.pathKind = kind.value;
      try { localStorage.setItem('arrivals-path-kind', state.pathKind); } catch { /* storage unavailable */ }
      renderPaths();
    };

    // The map follows the size of its box: window changes, mode switch and the resize grips
    const legendSpace = new ResizeObserver(placeLegend);
    for (const box of [el('stage'), el('legend'), document.querySelector('.log')]) legendSpace.observe(box);
    let resizeTimer;
    new ResizeObserver(() => { clearTimeout(resizeTimer); resizeTimer = setTimeout(resize, 120); }).observe(el('stage'));

    initGrips();

    const tip = el('tooltip');
    function nearestSource([x, y], radius) {
      let best = null, bestDist = radius;
      for (const s of state.sources.values()) {
        if (state.filter.cc && s.cc !== state.filter.cc) continue;
        const d = Math.hypot(s.x - x, s.y - y);
        if (d < bestDist) { bestDist = d; best = s; }
      }
      return best;
    }
    function showTip([x, y], radius, touch) {
      const best = nearestSource([x, y], radius);
      tip.hidden = !best;
      canvas.classList.toggle('pickable', !!(best && best.cc && !touch));
      if (!best) return;
      const only = best.cc && state.filter.cc !== best.cc;
      tip.innerHTML = `<b>${esc(best.place || 'Unknown')}</b><br>${fmt(best.count)} request${best.count === 1 ? '' : 's'}` +
        `<br><span class="blocked">${fmt(best.blocked)} attacks or blocked</span>` +
        (!best.cc ? '' : touch
          ? `<br><button type="button" data-cc="${esc(best.cc)}">${only ? 'Show only ' + esc(countryName(best.cc)) : 'Show all countries'}</button>`
          : `<br><span class="muted">Click: ${only ? 'show only ' + esc(countryName(best.cc)) : 'show all countries'}</span>`);
      tip.classList.toggle('touch', !!touch);
      tip.style.left = Math.max(4, Math.min(width - 190, x + 12)) + 'px';
      tip.style.top = Math.max(4, Math.min(height - 80, y + 12)) + 'px';
    }
    canvas.addEventListener('mousemove', (e) => { if (!state.drag) showTip(local(e), 10); });
    canvas.addEventListener('mouseleave', () => { tip.hidden = true; });
    tip.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-cc]');
      if (!b) return;
      setFilter({ cc: state.filter.cc === b.dataset.cc ? '' : b.dataset.cc });
      tip.hidden = true;
      updateFigures();
    });
  }

  // ------------------------------------------------------------ Helpers

  function fmt(n) { return Number(n || 0).toLocaleString('en-US'); }
  function bytes(n) {
    const units = ['B', 'KB', 'MB', 'GB'];
    let i = 0;
    while (n >= 1000 && i < units.length - 1) { n /= 1000; i++; }
    return (i ? n.toFixed(n < 10 ? 1 : 0) : n) + ' ' + units[i];
  }
  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // ------------------------------------------------------------ Start

  bindControls();
  resize();
  requestAnimationFrame(frame);
  setInterval(() => { el('clock').textContent = new Date().toLocaleTimeString('en-GB'); }, 1000);
  setInterval(updateFigures, 1000);
  setInterval(renderLog, 300);

  const demo = window.ARRIVALS_DEMO || new URLSearchParams(location.search).has('demo');
  demo ? startLocalDemo() : poll();
})();
