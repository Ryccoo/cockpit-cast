// A real host, started isolated (COCKPITCAST_ISOLATED: no sim, capture, injector, mDNS, tray, updates or
// local screens) on a free port with a scratch data folder, so it can run next to a running MSFS and
// CockpitCast. Checks the window's pages, the APIs, the client protocol and the display apps list.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { ownName } from '../src/clientServer.mjs';

const HOST = fileURLToPath(new URL('../src/index.mjs', import.meta.url));
let proc, port, root, base, output = '';

const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => {
    const p = s.address().port;
    s.close(() => resolve(p));
  });
});

before(async () => {
  port = await freePort();
  base = `http://127.0.0.1:${port}`;
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-smoke-'));
  fs.mkdirSync(path.join(root, 'local', 'CockpitCast', 'thumbs'), { recursive: true });
  fs.writeFileSync(path.join(root, 'local', 'CockpitCast', 'thumbs', 'mfd.jpg'), 'saved before');
  const env = { ...process.env, COCKPITCAST_ISOLATED: '1', COCKPITCAST_PORT: String(port), LOCALAPPDATA: path.join(root, 'local'), APPDATA: path.join(root, 'roaming'), ProgramData: path.join(root, 'programdata') };
  delete env.COCKPITCAST_TRAY_PARENT;
  proc = spawn(process.execPath, [HOST], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  proc.stdout.on('data', (d) => (output += d));
  proc.stderr.on('data', (d) => (output += d));
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${base}/api/status`)).ok) return;
    } catch {}
    if (proc.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`host did not start:\n${output}`);
});

after(async () => {
  proc?.kill();
  await new Promise((r) => (proc?.exitCode !== null ? r() : proc.once('exit', r)));
  fs.rmSync(root, { recursive: true, force: true });
});

// A WebSocket client that collects messages; next(type) waits for one of that type.
function client(where = '/ws', options = {}, address = '127.0.0.1') {
  const ws = new WebSocket(`ws://${address}:${port}${where}`, options);
  const msgs = [];
  const waiters = [];
  ws.on('message', (data, binary) => {
    if (binary) return;
    const m = JSON.parse(String(data));
    msgs.push(m);
    for (const w of [...waiters]) if (w.pred(m)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(m); }
  });
  const next = (pred, ms = 5000) => {
    const p = typeof pred === 'string' ? (m) => m.type === pred : pred;
    const hit = msgs.find(p);
    if (hit) return Promise.resolve(hit);
    return new Promise((resolve, reject) => {
      const w = { pred: p, resolve };
      waiters.push(w);
      setTimeout(() => reject(new Error('no such message within ' + ms + ' ms')), ms);
    });
  };
  const open = new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  return { ws, msgs, next, open, send: (o) => ws.send(JSON.stringify(o)), closed: new Promise((r) => ws.once('close', r)) };
}

test('isolated: the log says so, and nothing touched the sim', () => {
  assert.match(output, /isolated \(tests\)/);
  assert.doesNotMatch(output, /SimConnect: connected|injecting/i);
});

test('the CockpitCast window and its old addresses', async () => {
  const screen = await fetch(`${base}/screen?screen=1`);
  assert.equal(screen.status, 200);
  assert.match(await screen.text(), /src="\/gauges.js"/);
  for (const p of ['/', '/editor', '/monitor.html']) {
    const r = await fetch(base + p);
    assert.equal(r.status, 200, p);
    const html = await r.text();
    assert.match(html, /<title>CockpitCast<\/title>/, p);
    assert.match(html, /src="\/shell.js"/, p);
  }
  const js = await fetch(`${base}/shell.js`);
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type'), /javascript/);
  const gauges = await fetch(`${base}/gauges.js`);
  assert.equal(gauges.status, 200);
  assert.match(gauges.headers.get('content-type'), /javascript/);
  for (const p of ['/logo.svg', '/favicon.svg']) {
    const r = await fetch(base + p);
    assert.equal(r.status, 200, p);
    assert.match(r.headers.get('content-type'), /^image\/svg\+xml/, p);
  }
  assert.equal((await fetch(`${base}/nothing-here`)).status, 404);
});

test('the start file for another PC: with an address that PC can reach', async () => {
  const get = (host) => new Promise((resolve, reject) => http.get(`${base}/start-screens.cmd`, { headers: { host } }, (r) => {
    let text = '';
    r.on('data', (d) => (text += d)).on('end', () => resolve({ r, address: /CC_ADDRESSES=(\S+)/.exec(text)[1].replace(/"$/, '') }));
  }).on('error', reject));
  const port = new URL(base).port, name = os.hostname().toLowerCase();
  const { r, address } = await get(`${name}:${port}`);
  assert.equal(r.statusCode, 200);
  assert.match(r.headers['content-disposition'], /^attachment; filename="CockpitCast screens\.cmd"$/);
  assert.equal(address, `http://${name}:${port}`, 'the way the other PC reached this one');
  // Made on the sim PC itself, or asked for under a name that is not ours: never localhost, never that name.
  for (const host of [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`, `evil.example:${port}`]) {
    assert.doesNotMatch((await get(host)).address, /localhost|127\.0\.0\.1|::1|evil/, host);
  }
});

test('APIs answer on this PC', async () => {
  const st = await (await fetch(`${base}/api/status`)).json();
  assert.ok(st && typeof st === 'object');
  const tr = await (await fetch(`${base}/api/troubleshoot`)).json();
  assert.ok(tr.setupHook.endsWith('setup-hook.mjs'));
  const st2 = await (await fetch(`${base}/api/startup`)).json();
  assert.ok('on' in st2);
  const hs = await (await fetch(`${base}/api/hook-setup`)).json();
  assert.equal(hs.community, null); // a scratch PC: no Community folder anywhere
});

test('a client gets welcome, status, displays, layouts and screens', async (t) => {
  const c = client();
  t.after(() => c.ws.close());
  await c.open;
  c.send({ type: 'hello', client: 'smoke test', protocol: 1 });
  const welcome = await c.next('welcome');
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(welcome.version, pkg.version);
  for (const type of ['status', 'displays', 'layouts', 'screens']) await c.next(type);
  const screens = await c.next('screens');
  assert.ok(Array.isArray(screens.screens) && screens.screens.length >= 1);
});

test('knob settings for screens on this PC: changed from this PC, sent with the screens list', async (t) => {
  const c = client();
  t.after(() => c.ws.close());
  await c.open;
  c.send({ type: 'hello', client: 'Layout editor', protocol: 1 });
  const first = await c.next('screens');
  assert.deepEqual(first.localKnobs, { holdSeconds: 5, dragAnywhere: true, tapDeselects: true });
  c.send({ type: 'setLocalScreens', knobs: { holdSeconds: 0, dragAnywhere: false } }); // loopback: allowed
  const m = await c.next((x) => x.type === 'screens' && x.localKnobs?.holdSeconds === 0);
  assert.deepEqual(m.localKnobs, { holdSeconds: 0, dragAnywhere: false, tapDeselects: true });
  c.send({ type: 'setLocalScreens', knobs: { holdSeconds: 5, dragAnywhere: true } });
  await c.next((x) => x.type === 'screens' && x.localKnobs?.holdSeconds === 5);
});

// This PC's own network address: a connection to it does not come from loopback, like another computer's.
const lanAddress = Object.values(os.networkInterfaces()).flat().find((i) => i?.family === 'IPv4' && !i.internal)?.address;

test('settings for screens on this PC are refused from another computer', { skip: !lanAddress && 'no network address' }, async (t) => {
  const c = client('/ws', {}, lanAddress);
  t.after(() => c.ws.close());
  await c.open;
  c.send({ type: 'hello', client: 'Layout editor', protocol: 1 });
  await c.next('screens');
  c.send({ type: 'setLocalScreens', knobs: { holdSeconds: 30 }, onTop: false });
  const err = await c.next('error');
  assert.match(err.message, /only on the sim PC/);
  for (const m of [{ type: 'setEfbPopOut', on: true }, { type: 'setEfbApps', size: 'large' }]) {
    c.send(m);
    assert.match((await c.next('error')).message, /only on the sim PC/, m.type);
  }
  const local = client();
  t.after(() => local.ws.close());
  await local.open;
  local.send({ type: 'hello', client: 'Layout editor', protocol: 1 });
  const s = await local.next('screens');
  assert.equal(s.localKnobs.holdSeconds, 5, 'unchanged');
  assert.equal(s.localOnTop, true, 'unchanged');
  assert.deepEqual((await local.next('status')).efb, { popOut: false, apps: 'small' }, 'unchanged');
});

test('display apps: one row per app window, the settings page as a mark', async (t) => {
  const app = client(), settings = client(), page = client();
  t.after(() => [app, settings, page].forEach((c) => c.ws.close()));
  await Promise.all([app.open, settings.open, page.open]);
  const local = client();
  t.after(() => local.ws.close());
  await local.open;
  local.send({ type: 'hello', client: 'Local screen 1', role: 'local', protocol: 1 }); // a local screen's page: not an app
  app.send({ type: 'hello', client: 'phone', device: 'phone-1', window: 'Window 1', shows: 'screen 2: MFD', protocol: 1, version: '9.9.9' });
  settings.send({ type: 'hello', client: 'phone', device: 'phone-1', window: 'Settings', role: 'settings', protocol: 1 });
  page.send({ type: 'hello', client: 'Layout editor', protocol: 1 });
  page.send({ type: 'subscribeApps' });
  const m = await page.next((x) => x.type === 'apps' && x.apps === 1 && x.list.length === 1 && x.list[0].settingsOpen);
  assert.equal(m.list[0].name, 'phone-1');
  assert.equal(m.list[0].window, 'Window 1');
});

test('a connection that never says hello is closed after 10 s and never listed', async (t) => {
  const silent = client(), page = client();
  t.after(() => [silent, page].forEach((c) => c.ws.close()));
  await Promise.all([silent.open, page.open]);
  page.send({ type: 'hello', client: 'Layout editor', protocol: 1 });
  page.send({ type: 'subscribeApps' });
  const m = await page.next('apps');
  assert.ok(m.list.every((a) => a.name), 'no unnamed rows');
  const t0 = Date.now();
  await Promise.race([silent.closed, new Promise((_, j) => setTimeout(() => j(new Error('not closed')), 13000))]);
  assert.ok(Date.now() - t0 > 8000);
});

test('update actions are refused for pages on other computers only (this one is loopback)', async (t) => {
  const c = client();
  t.after(() => c.ws.close());
  await c.open;
  c.send({ type: 'hello', client: 'Layout editor', protocol: 1 });
  c.send({ type: 'checkUpdate' }); // updates are off when isolated: must just do nothing
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(!c.msgs.some((m) => m.type === 'error'), JSON.stringify(c.msgs.filter((m) => m.type === 'error')));
});

/// Sends these bytes to the host as they are, and gives the first line of its answer.
const raw = (bytes, address = '127.0.0.1') => new Promise((resolve) => {
  let got = '';
  const s = net.connect(port, address, () => s.write(bytes)).on('data', (d) => (got += d)).on('error', () => {}).on('close', () => resolve(got.split('\r\n')[0]));
  setTimeout(() => s.destroy(), 500);
});
test('a request that is none does not end the host', async () => {
  assert.match(await raw('GET // HTTP/1.1\r\nHost: x\r\n\r\n'), / 400 /);
  assert.equal(await raw('GET // HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n'), '');
  assert.ok((await fetch(`${base}/api/status`)).ok);
});
test('a bad message from another computer to the address of the sim pages does not end the host', { skip: !lanAddress && 'no network address' }, async () => {
  const hello = `GET /hook HTTP/1.1\r\nHost: ${lanAddress}:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: MTIzNDU2Nzg5MDEyMzQ1Ng==\r\n\r\n`;
  assert.match(await raw(Buffer.concat([Buffer.from(hello), Buffer.from([0xf1, 0x80, 0, 0, 0, 0])]), lanAddress), / 101 /);
  assert.ok((await fetch(`${base}/api/status`)).ok);
});

test('pages from another site are refused: no WebSocket, no local API', async () => {
  const c = client('/ws', { headers: { origin: 'http://some-site.example' } });
  await assert.rejects(c.open);
  const ours = client('/ws', { headers: { origin: `http://127.0.0.1:${port}` } });
  await ours.open; // our own pages send our origin
  ours.ws.close();
  const status = await new Promise((resolve, reject) => {
    const req = http.request(`${base}/api/inject`, { method: 'POST', headers: { origin: 'http://some-site.example' } }, (res) => resolve(res.statusCode));
    req.on('error', reject);
    req.end();
  });
  assert.equal(status, 403);
});

test('a site that points its own name at this PC (DNS rebinding) is refused', async () => {
  // Origin and Host match, but the name is not one of this PC's.
  const c = client('/ws', { headers: { origin: `http://rebind.example:${port}`, host: `rebind.example:${port}` } });
  await assert.rejects(c.open);
  const named = client('/ws', { headers: { origin: `http://localhost:${port}`, host: `localhost:${port}` } });
  await named.open; // our own pages opened as localhost
  named.ws.close();
});

test("this PC's own names: localhost, its name, NAME.local and its addresses", () => {
  for (const h of ['localhost', '127.0.0.1', '[::1]', os.hostname(), `${os.hostname()}.local`.toUpperCase()]) assert.ok(ownName(h), h);
  for (const h of ['rebind.example', 'localhost.example', '10.255.255.254x']) assert.ok(!ownName(h), h);
});

test('cockpit controls: a press is refused while off and reaches the hook once switched on', async (t) => {
  const hook = client('/hook'), app = client();
  t.after(() => [hook, app].forEach((c) => c.ws.close()));
  await Promise.all([hook.open, app.open]);
  hook.send({ type: 'hello', page: 'smoke test page', version: 'test' });
  app.send({ type: 'hello', client: 'tablet', device: 'tablet', deviceId: 'smoke-0123456789', protocol: 1 });
  assert.deepEqual(await app.next('control'), { type: 'control', enabled: false, allowed: true, reason: 'off' });

  app.send({ type: 'press', event: 'AS1000_PFD_SOFTKEYS_1' });
  assert.match((await app.next('pressRefused')).message, /off/);

  app.send({ type: 'setControl', on: true }); // this test runs on the sim PC (loopback): allowed
  await app.next((m) => m.type === 'control' && m.enabled);
  app.send({ type: 'press', event: 'AS1000_PFD_SOFTKEYS_2' });
  assert.deepEqual(await hook.next('hEvent'), { type: 'hEvent', name: 'AS1000_PFD_SOFTKEYS_2' });
  app.send({ type: 'press', event: 'K:AP_ALT_VAR_INC:1000' });
  assert.deepEqual(await hook.next('kEvent'), { type: 'kEvent', name: 'AP_ALT_VAR_INC', value: 1000 });

  app.send({ type: 'press', event: '(>K:TOGGLE_MASTER_BATTERY)' });
  assert.equal((await app.next((m) => m.type === 'pressRefused' && m.event.startsWith('('))).message, 'not a cockpit event name');
  app.send({ type: 'setControl', on: false });
  await app.next((m) => m.type === 'control' && !m.enabled);
});

test('the EFB pop-out setting: off by default, switched on from the sim PC, in the status', async (t) => {
  const hook = client('/hook'), app = client();
  t.after(() => [hook, app].forEach((c) => c.ws.close()));
  await Promise.all([hook.open, app.open]);
  hook.send({ type: 'layout', displays: [] }); // told once it said which displays it holds
  assert.deepEqual(await hook.next('efb'), { type: 'efb', popOut: false });
  app.send({ type: 'hello', client: 'settings', role: 'local', protocol: 1 });
  assert.equal((await app.next('status')).efb.popOut, false);
  app.send({ type: 'setEfbPopOut', on: true });
  await app.next((m) => m.type === 'status' && m.efb?.popOut === true);
  app.send({ type: 'setEfbPopOut', on: false });
  await app.next((m) => m.type === 'status' && m.efb?.popOut === false);
  app.send({ type: 'setEfbApps', size: 'large' });
  await app.next((m) => m.type === 'status' && m.efb?.apps === 'large');
  app.send({ type: 'setEfbApps', size: 'small' });
  await app.next((m) => m.type === 'status' && m.efb?.apps === 'small');
});

test('a touch: only displays the hook says take one, from a screen to the page that holds it', async (t) => {
  const hook = client('/hook'), app = client();
  t.after(() => [hook, app].forEach((c) => c.ws.close()));
  await Promise.all([hook.open, app.open]);
  hook.send({ type: 'hello', page: 'smoke test page', version: 'test' });
  const at = { read: { x: 0, y: 0 }, crop: { w: 1024, h: 768 }, texture: { w: 1024, h: 768 } };
  hook.send({ type: 'layout', displays: [{ id: 'pfd', tag: 'as1000-pfd', touch: true, ...at }, { id: 'mfd', tag: 'as1000-mfd', ...at }] });
  app.send({ type: 'hello', client: 'smoke touch', role: 'local', protocol: 1 });
  const m = await app.next((x) => x.type === 'displays' && x.displays.some((d) => d.touch));
  assert.deepEqual(m.displays.filter((d) => d.touch).map((d) => d.id), ['pfd']);
  app.send({ type: 'setControl', on: true });
  await app.next((x) => x.type === 'control' && x.enabled);
  app.send({ type: 'pointer', display: 'mfd', kind: 'down', x: 0.5, y: 0.5 });
  assert.match((await app.next('pressRefused')).message, /does not take touches/);
  app.send({ type: 'zoom', display: 'mfd', steps: 1, x: 0.5, y: 0.5 });
  assert.match((await app.next((x) => x.type === 'pressRefused' && x.event === 'zoom')).message, /does not take touches/);
  app.send({ type: 'pointer', display: 'pfd', kind: 'down', x: 0.25, y: 0.5 });
  assert.deepEqual(await hook.next('pointer'), { type: 'pointer', display: 'pfd', kind: 'down', x: 0.25, y: 0.5 });
  app.send({ type: 'zoom', display: 'pfd', steps: -2, x: 0.25, y: 0.5 });
  assert.deepEqual(await hook.next('zoom'), { type: 'zoom', display: 'pfd', steps: -2, x: 0.25, y: 0.5 });
  app.ws.close(); // gone with the finger down
  assert.equal((await hook.next((x) => x.type === 'pointer' && x.kind !== 'down')).kind, 'cancel');

  // Wi-Fi gone with the finger down: no close, only silence. The button must not stay pressed for long.
  const lost = client('/ws', { autoPong: false });
  t.after(() => lost.ws.close());
  await lost.open;
  lost.send({ type: 'hello', client: 'smoke touch', role: 'local', protocol: 1 });
  hook.msgs.length = 0;
  lost.send({ type: 'pointer', display: 'pfd', kind: 'down', x: 0.25, y: 0.5 });
  await hook.next('pointer');
  assert.equal((await hook.next((x) => x.type === 'pointer' && x.kind !== 'down', 8000)).kind, 'cancel');
  lost.send({ type: 'setControl', on: false });
  await lost.next((x) => x.type === 'control' && !x.enabled);
  hook.ws.close();
});

test('Refresh pictures: the editor is told how many are to come', async (t) => {
  const hook = client('/hook'), app = client();
  t.after(() => [hook, app].forEach((c) => c.ws.close()));
  await Promise.all([hook.open, app.open]);
  app.send({ type: 'hello', client: 'smoke editor', role: 'editor', protocol: 1 });
  app.send({ type: 'subscribeCatalog' });
  assert.deepEqual((({ taking, missed }) => ({ taking, missed }))(await app.next('catalog')), { taking: 0, missed: [] });
  hook.send({ type: 'hello', page: 'smoke test page', version: 'test' });
  hook.send({ type: 'layout', displays: [{ id: 'pfd', tag: 'as1000-pfd', read: { x: 0, y: 0 }, crop: { w: 1024, h: 768 }, texture: { w: 1024, h: 768 } }] });
  await app.next((m) => m.type === 'catalog' && m.present.includes('pfd'));
  app.send({ type: 'refreshPictures' });
  assert.deepEqual((await app.next((m) => m.type === 'catalog' && m.taking)).taking, 1);
  hook.ws.close();
  await app.next((m) => m.type === 'catalog' && !m.present.length && !m.taking && app.msgs.indexOf(m) > app.msgs.findIndex((x) => x.taking));
});

test('the saved picture of a display: the browser keeps the one of a given time', async () => {
  const get = (where) => fetch(`${base}/thumb/${where}`);
  assert.equal((await get('pfd.jpg')).status, 404);
  assert.equal(await (await get('mfd.jpg')).text(), 'saved before');
  assert.equal((await get('mfd.jpg')).headers.get('cache-control'), 'no-cache');
  assert.match((await get('mfd.jpg?t=1')).headers.get('cache-control'), /immutable/);
});

test('cockpit brightness: the hook reports the backlight level, apps get it per display (0.4-1)', async (t) => {
  const hook = client('/hook'), app = client();
  t.after(() => [hook, app].forEach((c) => c.ws.close()));
  await Promise.all([hook.open, app.open]);
  hook.send({ type: 'hello', page: 'smoke test page', version: 'test' });
  app.send({ type: 'hello', client: 'smoke brightness', protocol: 1 });
  await app.next('displays');
  hook.send({ type: 'brightness', displays: { pfd: 0.5 } }); // the G1000 NXi's 0.01-2 scale (config/displays.json)
  const m = await app.next((x) => x.type === 'displays' && x.displays.find((d) => d.id === 'pfd')?.brightness < 1);
  assert.equal(m.displays.find((d) => d.id === 'pfd').brightness, 0.7); // setting sqrt(0.5 / 2) = 50%: 0.4 + 0.6 * 0.5
  assert.equal(m.displays.find((d) => d.id === 'mfd').brightness, 1, 'not reported: full');
  hook.ws.close(); // the cockpit is gone: full brightness again
  await app.next((x) => x.type === 'displays' && x.displays.find((d) => d.id === 'pfd')?.brightness === 1);
});

test('a screen in a web browser: /view; WebRTC requests from another site refused, large ones too', async () => {
  const view = await fetch(`${base}/view?screen=1`);
  assert.equal(view.status, 200);
  assert.match(await view.text(), /RTCPeerConnection/);
  const post = (pathname, body, headers = {}) => new Promise((resolve, reject) => {
    const req = http.request(`${base}${pathname}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on('error', (e) => (e.code === 'ECONNRESET' || e.code === 'EPIPE' ? resolve('reset') : reject(e)));
    req.end(body);
  });
  assert.equal(await post('/webrtc/offer', '{"display":"pfd"}', { origin: 'http://some-site.example' }), 403);
  assert.ok([413, 'reset'].includes(await post('/webrtc/answer', JSON.stringify({ id: 'x', sdp: 'x'.repeat(70000) }))));
  assert.equal(await post('/webrtc/answer', '{"id":"none","sdp":""}'), 404);
  // Video belongs to the page's connection: the key from "welcome" counts while it is open.
  const page = client();
  await page.open;
  const { page: key } = await page.next('welcome');
  assert.match(key, /^[0-9a-f-]{36}$/);
  assert.notEqual(await post('/webrtc/offer', JSON.stringify({ display: 'pfd', page: key })), 410);
  page.ws.close();
  await new Promise((r) => page.ws.once('close', r));
  assert.equal(await post('/webrtc/offer', JSON.stringify({ display: 'pfd', page: key })), 410);
  assert.equal(await post('/webrtc/offer', JSON.stringify({ display: 'pfd', page: null })), 410);
});
