// Regression tests in a real browser, started by tests/run-ui.sh. Chrome is controlled through its
// DevTools protocol; everything stays on the loopback address.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';

const root = new URL('../dist/demo/', import.meta.url).pathname;
const chrome = [process.env.CHROME, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => p && existsSync(p));
if (!chrome) { console.error('Chrome not found. Set CHROME=/path/to/chrome'); process.exit(2); }

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
function check(name, ok, detail) {
  if (!ok) failed++;
  console.log(`  ${ok ? 'ok   ' : 'FAIL '} ${name}${ok ? '' : ' ' + JSON.stringify(detail)}`);
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const site = createServer(async (req, res) => {
  const path = normalize(new URL(req.url, 'http://x').pathname);
  try {
    const body = await readFile(join(root, path === '/' ? 'index.html' : path));
    res.writeHead(200, { 'Content-Type': TYPES[extname(path)] || (path === '/' ? 'text/html' : 'application/octet-stream') }).end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise((r) => site.listen(0, '127.0.0.1', r));

const profile = mkdtempSync(join(tmpdir(), 'arrivals-ui-'));
const args = ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run',
  '--disable-background-networking', '--no-proxy-server', 'about:blank'];
if (process.getuid?.() === 0) args.unshift('--no-sandbox'); // Chrome refuses to start as root otherwise
const browser = spawn(chrome, args, { stdio: ['ignore', 'ignore', 'pipe'] });

try {
  const address = await new Promise((done, fail) => {
    let text = '';
    const timer = setTimeout(() => fail(new Error('Chrome did not start: ' + text)), 20000);
    browser.stderr.on('data', (c) => {
      text += c;
      const m = text.match(/ws:\/\/(127\.0\.0\.1:\d+)/);
      if (m) { clearTimeout(timer); done(m[1]); }
    });
    browser.on('exit', () => fail(new Error('Chrome ended: ' + text)));
  });
  const page = (await (await fetch(`http://${address}/json`)).json()).find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, f) => { ws.onopen = r; ws.onerror = f; });
  const open = new Map(), errors = [];
  let id = 0;
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (!m.id) return;
    const { done, fail } = open.get(m.id);
    open.delete(m.id);
    m.error ? fail(new Error(m.error.message)) : done(m.result);
  };
  const send = (method, params = {}) => new Promise((done, fail) => {
    open.set(++id, { done, fail });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const run = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, userGesture: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const click = (what) => run(`document.getElementById('${what}').click()`);
  const size = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });

  await send('Runtime.enable');
  await send('Page.enable');
  await size(1440, 900);
  await send('Page.navigate', { url: `http://127.0.0.1:${site.address().port}/` });
  await wait(1500);

  // Distance of the server's white point from the middle of the map; null if it is not near it
  const offset = () => run(`(() => {
    const c = document.querySelector('#stage canvas') || document.querySelector('canvas'), s = c.width / c.clientWidth, R = Math.round(60 * s);
    const d = c.getContext('2d').getImageData(c.width / 2 - R, c.height / 2 - R, 2 * R, 2 * R).data;
    let sx = 0, sy = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) {
      const x = (i / 4) % (2 * R) - R, y = Math.floor(i / 4 / (2 * R)) - R;
      // Not the label above right of the point
      if (d[i] > 215 && d[i + 1] > 215 && d[i + 2] > 215 && Math.abs(y) < 9 * s && x < 9 * s) { sx += x; sy += y; n++; }
    }
    return n > 10 ? Math.hypot(sx, sy) / n / s : null;
  })()`);
  const centered = async (name) => { const d = await offset(); check(name, d !== null && d < 2, d); };

  console.log('Map position');
  check('the finer map is not loaded at first', await run('!window.WORLD_DETAIL'));
  await click('zoomReset');
  await wait(400);
  await centered('the button puts the server in the middle');
  for (let i = 0; i < 6; i++) await click('zoomIn');
  await wait(1200);
  check('the finer map is loaded when zoomed in', await run('!!window.WORLD_DETAIL'));
  await centered('server in the middle at 15x');
  const steps = [['kiosk view', () => click('modeKiosk')], ['back to the dashboard', () => click('modeDashboard')],
    ...[[1024, 768], [1920, 1080], [3840, 2160], [800, 900], [390, 844], [1440, 900]].map(([w, h]) => [`window ${w} x ${h}`, () => size(w, h)]),
    ['kiosk view again', () => click('modeKiosk')], ...[[901, 600], [2560, 1080], [1440, 900]].map(([w, h]) => [`kiosk ${w} x ${h}`, () => size(w, h)]),
    ['dashboard again', () => click('modeDashboard')]];
  for (const [name, step] of steps) { await step(); await wait(700); await centered(`15x, ${name}: server stays in the middle`); }
  await click('zoomReset');
  await wait(400);
  check('second click shows the whole world', await offset() === null);

  console.log('Legend in kiosk view');
  await click('modeKiosk');
  const legend = `(() => {
    const box = (q) => { const e = document.querySelector(q); const b = e && e.getBoundingClientRect(); return b && b.width ? b : null; };
    const l = box('#legend'), meets = (b) => b && l.left < b.right && l.right > b.left && l.top < b.bottom && l.bottom > b.top;
    const free = [...document.querySelectorAll('#legend button')].filter((b) => {
      const c = b.getBoundingClientRect(), y = c.top + c.height / 2;
      return [c.left + 2, c.left + c.width / 2, c.right - 2].every((x) => b.contains(document.elementFromPoint(x, y)));
    }).length;
    return { free, covered: ['.log', '.figures', '.attackers', '#replayBar'].filter((q) => meets(box(q))) };
  })()`;
  const LOGS = [[null, null], [300, 200], [2000, 300], [2000, 2000], [500, 2000]];
  for (const [w, h] of [[901, 600], [1024, 768], [1280, 720], [1440, 900], [1920, 1080], [2560, 1080], [3840, 2160]]) {
    await size(w, h);
    const bad = [];
    for (const [lw, lh] of LOGS) {
      await run(`{ const s = document.querySelector('.layout').style;
        ${lw ? `s.setProperty('--klog-w', '${lw}px'); s.setProperty('--klog-h', '${lh}px');` : `s.removeProperty('--klog-w'); s.removeProperty('--klog-h');`} }`);
      await wait(250);
      const r = await run(legend);
      if (r.free !== 5 || r.covered.length) bad.push({ log: [lw, lh], ...r });
    }
    check(`${w} x ${h}: all five categories free with every log size`, !bad.length, bad);
  }
  await size(901, 600);
  await click('replayBtn');
  await wait(1200);
  const r = await run(legend);
  check('also during a replay', r.free === 5 && !r.covered.length && await run("document.body.classList.contains('replaying')"), r);

  check('no script errors', !errors.length, errors);
  ws.close();
} catch (e) {
  failed++;
  console.error('FAIL', e);
} finally {
  const ended = browser.exitCode === null ? new Promise((r) => browser.once('exit', r)) : null;
  browser.kill();
  await ended;
  site.closeAllConnections();
  site.close();
  // Chrome's helper processes may still write for a moment
  for (let i = 0; i < 20; i++) {
    try { rmSync(profile, { recursive: true, force: true }); break; } catch { await wait(250); }
  }
}
console.log(failed ? `\n${failed} browser test(s) failed` : '\nall browser tests passed');
process.exitCode = failed ? 1 : 0;
