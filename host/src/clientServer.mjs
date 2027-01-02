// HTTP + WebSocket server for client apps. See docs/protocol.md section 2.

import { randomUUID } from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { PROTOCOL_VERSION, encodeClientVideo } from './protocol.mjs';
import { SIMVARS, SIMVAR_KEYS } from './simvars.mjs';
import { ValueHub } from './valueHub.mjs';
import { DEVICE_ID } from './control.mjs';
import { SavedFile } from './files.mjs';
import { webBase } from './screens.mjs';
import { startFile } from './startFile.mjs';
import { makeLog } from './log.mjs';

const log = makeLog('clients');
const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const MAX_BUFFERED = 1024 * 1024;
// Video: a device with more than this unsent skips frames until the next keyframe (it falls behind
// otherwise: every video frame builds on the one before, so none can be left out alone).
const VIDEO_MAX_BUFFERED = 256 * 1024;
// The CockpitCast window (editor.html + shell.js); /editor and the former monitor page lead to it too.
// /screen: one screen's layout, full window, for the local screen viewer (localScreens.mjs).
// A device with a finger down in the cockpit is asked this often whether it is still there, and its finger
// comes off after this long without a word from it: the button must not stay pressed when Wi-Fi drops.
const TOUCH_PING_MS = 1500, TOUCH_SILENT_MS = 4000;
const TURN_MS = 400; // after the page of a screen was turned: presses on it that are not meant for the new page
const PAGES = { '/': 'editor.html', '/monitor.html': 'editor.html', '/editor': 'editor.html', '/editor.html': 'editor.html', '/shell.js': 'shell.js', '/screen': 'screen.html', '/webrtc-test': 'webrtc-test.html', '/view': 'screen.html' }; // skip frames for a client with more than this unsent

export class ClientServer {
  constructor({ port, hub, getStatus, getDetail = () => ({}), onWanted = () => {}, onDataWanted = () => {}, onInstallUpdate = null, onSetUpdateBeta = null, onCheckUpdate = null, onSetLocalScreens = null, video = null, webrtc = null, control = null, efb = null, layouts = null, components = null, simValues = null, screens = null, catalog = null, maxDataHz = 60, version, dataDir = null }) {
    // Paused apps (by device and window): they get nothing, so nothing is captured for them. Kept on disk.
    this.paused = new Set();
    this.savedPaused = new SavedFile(dataDir ? path.join(dataDir, 'paused-apps.json') : null, {
      log,
      take: (saved) => { this.paused = new Set(saved.paused ?? []); },
      give: () => JSON.stringify({ paused: [...this.paused] }, null, 2),
      again: () => { for (const c of this.clients) if (c.kind === 'app' && this.paused.has(c.key)) this.setPaused(c, true, false); },
    });
    this.appsTimer = setInterval(() => this.sendApps(), 2000);
    // Every 30 s: a connection that did not answer the last ping is gone (a device that slept or left
    // the network without closing it) and is dropped.
    this.pingTimer = setInterval(() => {
      for (const c of this.clients) {
        if (c.alive === false) {
          log.info(`client #${c.id}${c.name ? ` "${c.name}"` : ''} stopped answering; dropping it`);
          c.ws.terminate();
          continue;
        }
        c.alive = false;
        try {
          c.ws.ping();
        } catch {}
      }
    }, 30_000);
    this.touchTimer = setInterval(() => {
      for (const c of this.control?.holders() ?? []) {
        if (!c.ws) continue; // a local screen
        if (Date.now() - c.heardAt > TOUCH_SILENT_MS) {
          log.info(`client #${c.id}${c.name ? ` "${c.name}"` : ''} is silent with a finger down; letting go`);
          this.control.left(c);
        } else {
          try {
            c.ws.ping();
          } catch {}
        }
      }
    }, TOUCH_PING_MS);
    this.onInstallUpdate = onInstallUpdate;
    this.onSetUpdateBeta = onSetUpdateBeta;
    this.onCheckUpdate = onCheckUpdate;
    this.onSetLocalScreens = onSetLocalScreens;
    this.control = control;
    this.efb = efb;
    this.video = video;
    this.webrtc = webrtc; // WebRTC viewers in browsers (webrtc.mjs)
    this.layouts = layouts;
    this.components = components;
    this.simValues = simValues; // any value of the sim (simValues.mjs)
    this.values = simValues && new ValueHub(simValues); // what components show
    this.catalog = catalog;
    this.screens = screens;
    this.onDataWanted = onDataWanted;
    this.maxDataHz = maxDataHz;
    this.dataWanted = 0;
    this.port = port;
    this.hub = hub;
    this.getStatus = getStatus;
    this.getDetail = getDetail;
    this.onWanted = onWanted;
    this.version = version;
    this.clients = new Set();
    this.nextId = 1;
    this.turned = new Map(); // screen id -> when its page was turned last
    this.upgrades = new Map(); // path -> WebSocketServer (noServer)
    this.api = new Map(); // 'METHOD /path' -> async (req, body) => json; loopback callers only
  }

  /// Extra WebSocket endpoint on the same port (e.g. /hook for the Community hook).
  addUpgrade(path, wss) {
    this.upgrades.set(path, wss);
  }

  /// Local-only HTTP API endpoint. The handler returns a JSON-able value.
  addApi(method, path, fn) {
    this.api.set(`${method} ${path}`, fn);
  }

  start() {
    this.http = http.createServer((req, res) => this.onHttp(req, res));
    this.wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });
    this.wss.on('connection', (ws, req) => this.onClient(ws, req));
    this.upgrades.set('/ws', this.wss);
    this.http.on('upgrade', (req, socket, head) => {
      const where = pathOf(req)?.pathname;
      const wss = this.upgrades.get(where);
      if (!wss) return socket.destroy();
      // A web page from another site must not drive CockpitCast through the visitor's browser. The hook's
      // pages are the sim's own (their origin is the sim's UI, not ours); /hook takes localhost only.
      if (where !== '/hook' && !sameOrigin(req)) {
        log.warn(`refused a connection from a page on ${req.headers.origin}`);
        return socket.destroy();
      }
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
    });
    // ('same': a device whose video stopped has not got this picture yet. The others have it.)
    for (const event of ['frame', 'same']) this.hub.on(event, (d) => {
      for (const c of this.clients) if (c.subs.has(d.id)) this.trySend(c, d.id);
    });
    this.hub.on('displays', () => this.broadcast({ type: 'displays', displays: this.hub.list() }));
    this.video?.on('frame', (id, f) => this.sendVideo(id, f));
    this.video?.on('state', (id, state) => this.videoState(id, state));
    this.webrtc?.on('change', () => this.wantedChanged());
    this.control?.on('change', () => {
      for (const c of this.clients) this.sendControl(c);
      this.sendApps();
    });
    if (this.components && this.simValues) {
      this.layoutsTold = JSON.stringify(this.layoutsMessage());
      this.cockpitChanged();
      this.simValues.on('fitted', () => this.cockpitChanged());
    }
    this.components?.on('change', () => {
      this.broadcastLayouts();
      for (const c of this.clients) if (c.components) this.sendComponents(c);
    });
    this.simValues?.on('errors', () => {
      for (const c of this.clients) if (c.data) this.sendValueErrors(c);
    });
    this.simValues?.on('recorded', (change) => {
      for (const c of this.clients) if (c.recording) this.send(c, { type: 'recorded', ...change });
    });
    this.catalog?.on('change', () => {
      const msg = { type: 'catalog', ...this.catalog.build() };
      for (const c of this.clients) if (c.catalog) this.send(c, msg);
    });
    return new Promise((resolve, reject) => {
      this.http.once('error', reject);
      this.http.listen(this.port, () => {
        log.info(`listening on port ${this.port}`);
        resolve();
      });
    });
  }

  onHttp(req, res) {
    const url = pathOf(req);
    if (!url) return void res.writeHead(400).end();
    const api = this.api.get(`${req.method} ${url.pathname}`);
    if (api) {
      if (!isLoopback(req.socket.remoteAddress)) return void res.writeHead(403).end('local only');
      if (!sameOrigin(req)) return void res.writeHead(403).end('not from another site');
      Promise.resolve()
        .then(() => api(req))
        .then((out) => {
          res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
          res.end(JSON.stringify(out ?? { ok: true }, null, 2));
        })
        .catch((e) => {
          res.writeHead(500, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: e.message }));
        });
      return;
    }
    // WebRTC viewers (webrtc.mjs): from devices on the network, but only from this host's own pages.
    if (req.method === 'POST' && (url.pathname === '/webrtc/offer' || url.pathname === '/webrtc/answer' || url.pathname === '/webrtc/stats') && this.webrtc) {
      if (!sameOrigin(req)) return void res.writeHead(403).end('not from another site');
      readBody(req)
        .then((body) => (url.pathname === '/webrtc/offer' ? this.webrtcOffer(body, req.socket.remoteAddress ?? '') : url.pathname === '/webrtc/answer' ? this.webrtc.answer(body) : this.webrtc.stats(body)))
        .then((out) => {
          res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
          res.end(JSON.stringify(out));
        })
        .catch((e) => {
          res.writeHead(e.status ?? 500, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: e.message }));
        });
      return;
    }
    if (url.pathname === '/api/status') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(this.fullStatus(), null, 2));
      return;
    }
    // Saved picture of a display (editor: displays not in the loaded cockpit).
    const thumb = /^\/thumb\/([a-z0-9_-]+)\.jpg$/.exec(url.pathname);
    if (thumb) {
      const file = this.catalog?.thumbFile(thumb[1]);
      if (!file) return void res.writeHead(404).end('not found');
      fs.readFile(file, (err, data) => {
        if (err) return void res.writeHead(404).end('not found');
        // (?t= says when it was taken: that picture never changes, so the browser may keep it.)
        res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': url.searchParams.has('t') ? 'max-age=31536000, immutable' : 'no-cache' });
        res.end(data);
      });
      return;
    }
    // Pictures of people's own components. The name is made from the content: it never changes.
    const picture = /^\/asset\/([^/]+)$/.exec(url.pathname);
    if (picture) {
      const file = this.components?.assetFile(picture[1]);
      if (!file) return void res.writeHead(404).end('not found');
      fs.readFile(file, (err, data) => {
        if (err) return void res.writeHead(404).end('not found');
        const type = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' }[file.split('.').at(-1)];
        res.writeHead(200, { 'content-type': type, 'x-content-type-options': 'nosniff', 'cache-control': 'max-age=31536000, immutable' });
        res.end(data);
      });
      return;
    }
    // Static scripts and pictures for the pages (e.g. /gauges.js, /logo.svg).
    const asset = /^\/([a-z0-9-]+\.(js|svg))$/.exec(url.pathname);
    if (asset) {
      fs.readFile(path.join(PUBLIC_DIR, asset[1]), (err, data) => {
        if (err) return void res.writeHead(404).end('not found');
        const type = asset[2] === 'svg' ? 'image/svg+xml' : 'text/javascript; charset=utf-8';
        res.writeHead(200, { 'content-type': type, 'cache-control': asset[2] === 'svg' ? 'max-age=3600' : 'no-store' });
        res.end(data);
      });
      return;
    }
    // For a PC on the network that opens its screens by itself. With the address by which that PC reached this one.
    if (url.pathname === '/start-screens.cmd') {
      const host = String(req.headers.host).replace(/:\d+$/, '');
      const reachable = ownName(host) && !/^(localhost|127\.0\.0\.1)$|\.localhost$|[^a-z0-9._-]/i.test(host);
      let body, why = 'This PC has no address on the network that another PC could use.';
      try { body = startFile(reachable ? `http://${host}:${this.port}` : webBase(this.port)); } catch (e) { // (a virus scanner may take it away)
        log.warn('start file', e.message);
        why = `CockpitCast on the sim PC cannot read its start file (${e.code}). Its log has more.`;
      }
      if (!body) return void res.writeHead(500, { 'content-type': 'text/plain' }).end(why);
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="CockpitCast screens.cmd"', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' });
      res.end(body);
      return;
    }
    const page = PAGES[url.pathname];
    if (page) {
      fs.readFile(path.join(PUBLIC_DIR, page), (err, data) => {
        if (err) {
          res.writeHead(500).end(`${page} missing`);
          return;
        }
        const type = page.endsWith('.js') ? 'text/javascript' : 'text/html';
        res.writeHead(200, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store' });
        res.end(data);
      });
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
  }

  onClient(ws, req) {
    const c = { id: this.nextId++, ws, name: null, addr: String(req.socket.remoteAddress ?? '').replace(/^::ffff:/, ''), subs: new Map(), sent: 0, skipped: 0, delaySum: 0, delayMax: 0, kind: 'app', paused: false, since: Date.now(), fps: 0, lastCount: 0 };
    // Pages and apps on the sim PC itself may press cockpit controls without being allowed one by one.
    c.local = isLoopback(c.addr);
    this.clients.add(c);
    log.info(`client #${c.id} connected from ${c.addr}`);
    c.pageKey = randomUUID(); // names this connection when the page asks for video over HTTP
    this.send(c, { type: 'welcome', protocol: PROTOCOL_VERSION, host: os.hostname(), version: this.version, page: c.pageKey });
    this.send(c, { type: 'displays', displays: this.hub.list() });
    this.send(c, { type: 'status', ...this.getStatus() });
    if (this.layouts) this.send(c, this.layoutsMessage());
    if (this.screens) this.send(c, { type: 'screens', screens: this.screens.list(), ...this.screens.extra() });
    c.sawDefaults = this.screens?.held; // (a window that is older than this host does not say what its list was made from)

    c.heardAt = Date.now();
    ws.on('pong', () => {
      c.alive = true;
      c.heardAt = Date.now();
    });
    // Every app and page says hello first. A connection that does not within 10 s is a leftover (e.g. an
    // older display app's abandoned connection attempt that got through late): close it.
    c.helloTimer = setTimeout(() => {
      if (c.name) return;
      log.info(`client #${c.id} from ${c.addr} said nothing for 10 s; closing it`);
      ws.terminate();
    }, 10_000);
    ws.on('message', (data, isBinary) => {
      c.heardAt = Date.now();
      if (isBinary) return;
      let msg;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return this.send(c, { type: 'error', message: 'invalid JSON' });
      }
      try {
        this.onMessage(c, msg);
      } catch (e) {
        // One message that is not what it should be never ends the host.
        log.warn(`client #${c.id}: message "${eventName(msg?.type)}" failed: ${e.stack}`);
        this.send(c, { type: 'error', message: 'this message could not be handled' });
      }
    });
    ws.on('close', () => {
      clearTimeout(c.helloTimer);
      for (const s of c.subs.values()) clearTimeout(s.timer);
      this.clients.delete(c);
      this.control?.left(c);
      this.webrtc?.left(c);
      this.appsChanged();
      if (c.catalog) this.catalogViewersChanged();
      this.values?.drop(c);
      this.recordingChanged();
      this.wantedChanged();
      this.dataWantedChanged();
      log.info(`client #${c.id}${c.name ? ` "${c.name}"` : ''} disconnected (sent ${c.sent}, skipped ${c.skipped})`);
    });
    ws.on('error', () => {});
  }

  /// A page asks for a display as WebRTC video. With its connection's key the video ends with the connection;
  /// without one (the test page) it lasts until the video itself fails.
  async webrtcOffer(body, addr) {
    const owner = body.page === undefined ? null : [...this.clients].find((c) => c.pageKey === body.page);
    if (owner === undefined) throw Object.assign(new Error('this page is not connected any more'), { status: 410 });
    return this.webrtc.offer(body, addr, owner);
  }

  onMessage(c, msg) {
    switch (msg.type) {
      case 'hello': {
        const str = (v, n = 64) => (v === undefined || v === null || v === '' ? null : String(v).slice(0, n));
        c.name = str(msg.client);
        // Apps say which device and window they are, and what they show (older apps only send a name).
        c.device = str(msg.device);
        c.window = str(msg.window, 32);
        c.shows = str(msg.shows, 80);
        c.screen = screenOf(msg);
        c.appVersion = str(msg.version, 16);
        c.platform = str(msg.platform, 16);
        // A random id the app keeps (display apps): the device's permission to press cockpit controls.
        c.deviceId = typeof msg.deviceId === 'string' && DEVICE_ID.test(msg.deviceId) ? msg.deviceId : null;
        c.tab = str(msg.tab, 32); // two tabs of one browser are two people's fingers
        // 'local': a local screen's layout page (public/screen.html), part of CockpitCast itself: not listed
        // as a display app, not counted as an open window.
        c.kind = c.name === 'Layout editor' ? 'editor' : c.name === 'Debug monitor' ? 'monitor' : msg.role === 'settings' ? 'settings' : msg.role === 'local' ? 'local' : 'app';
        // Browsers all send a general name ("iPad"): their own id tells them apart (a remembered Pause).
        c.key = c.platform === 'web' && c.deviceId ? `web|${c.deviceId}` : c.device ? `${c.device}|${c.window ?? ''}` : `${c.addr}|${c.name ?? ''}`;
        log.info(`client #${c.id} is "${c.name}"${c.window ? ` ${c.window}` : ''}${c.shows ? ` (${c.shows})` : ''} (protocol ${msg.protocol}${c.appVersion ? `, app ${c.appVersion}` : ''})`);
        if (c.kind === 'app' && this.paused.has(c.key)) this.setPaused(c, true, false);
        this.sendControl(c);
        this.appsChanged();
        break;
      }
      case 'shows': // an app's content changed (e.g. another screen chosen)
        c.shows = String(msg.shows ?? '').slice(0, 80) || null;
        c.screen = screenOf(msg);
        this.appsChanged();
        break;
      case 'subscribeApps': // the monitor page: the list of connected apps, now and every 2 s
        c.watchApps = true;
        this.sendApps(c);
        break;
      case 'unsubscribeApps':
        c.watchApps = false;
        break;
      case 'appAction': { // from the monitor page: { id, action: 'pause' | 'resume' | 'identify' }
        const t = [...this.clients].find((x) => x.id === Number(msg.id));
        if (!t) return this.send(c, { type: 'error', message: 'that app is no longer connected' });
        if (msg.action === 'pause' || msg.action === 'resume') this.setPaused(t, msg.action === 'pause', true);
        else if (msg.action === 'identify') this.send(t, { type: 'identify', seconds: 8 });
        else if (msg.action === 'allowControl' || msg.action === 'stopControl') {
          // Only on the sim PC: a device must not allow itself.
          if (!c.local) return this.send(c, { type: 'error', message: 'devices can be allowed to press cockpit controls only on the sim PC' });
          try {
            this.control?.setAllowed(t.deviceId, t.device ?? t.name, msg.action === 'allowControl');
          } catch (e) {
            this.send(c, { type: 'error', message: e.message });
          }
        }
        this.sendApps();
        break;
      }
      case 'subscribe': {
        const id = String(msg.display ?? '');
        if (!id) return this.send(c, { type: 'error', message: 'subscribe needs "display"' });
        // Down to 0.2 fps: a slow preview.
        const maxFps = clamp(Number(msg.maxFps) || 30, 0.2, 60);
        const prev = c.subs.get(id);
        if (prev) clearTimeout(prev.timer);
        // video: 'h264' from devices that can play it. They get JPEG frames until the video starts, and
        // again whenever it stops.
        // Only for displays the sim has: each display watched as video starts an encoder.
        const video = msg.video === 'h264' && !!this.video?.canVideo() && !!this.hub.get(id);
        c.subs.set(id, { maxFps, lastSentAt: 0, lastSeq: -1, timer: null, video, videoOn: false, synced: false });
        log.info(`client #${c.id} subscribed to ${id} @ ${maxFps} fps${video ? ' (video)' : ''}`);
        this.wantedChanged();
        if (video) this.video.requestKey(id);
        this.trySend(c, id);
        break;
      }
      case 'keyframe': { // the device's video decoder lost frames: send from the next keyframe on
        const s = c.subs.get(String(msg.display ?? ''));
        if (s?.video) {
          s.synced = false;
          this.video?.requestKey(String(msg.display));
        }
        break;
      }
      case 'unsubscribe': {
        const s = c.subs.get(String(msg.display ?? ''));
        if (s) clearTimeout(s.timer);
        c.subs.delete(String(msg.display ?? ''));
        this.wantedChanged();
        break;
      }
      case 'subscribeData': {
        const maxHz = clamp(Number(msg.maxHz) || 30, 1, this.maxDataHz);
        // vars: formulas of sim values (values.mjs) after the gauges' own ones, for components.
        const { vars, errors } = this.values?.want(c, msg.vars) ?? { vars: [], errors: {} };
        if (!c.data) log.info(`client #${c.id} subscribed to gauge data @ ${maxHz} Hz`);
        c.data = { maxHz, lastAt: 0, vars, errors };
        this.send(c, { type: 'dataVars', vars: [...SIMVAR_KEYS, ...vars], info: SIMVARS.map(({ key, name, unit, told }) => ({ key, name, unit, ...told })) });
        this.sendValueErrors(c);
        this.dataWantedChanged();
        break;
      }
      case 'subscribeCatalog':
        // The editor: every display seen, by aircraft. Sent now and on every change.
        if (!this.catalog) return this.send(c, { type: 'error', message: 'catalog not available' });
        c.catalog = true;
        this.catalogViewersChanged();
        this.send(c, { type: 'catalog', ...this.catalog.build() });
        break;
      case 'refreshPictures': // the button in the Insert window
        if (c.catalog) this.catalog.refresh();
        break;
      case 'unsubscribeCatalog':
        c.catalog = false;
        this.catalogViewersChanged();
        break;
      case 'subscribeComponents': // the editor: the components themselves, now and on every change
        if (!this.components) return this.send(c, { type: 'error', message: 'components not available' });
        c.components = true;
        this.sendComponents(c);
        this.sendCockpit(c);
        break;
      // Components are made on the sim PC only. (Layouts can be changed from other devices too, with what their
      // buttons and components press: whether a press goes through is up to the device that is pressed on, control.mjs.)
      case 'saveComponent':
        if (!c.local) return this.send(c, { type: 'error', message: COMPONENTS_HERE });
        try {
          // renamed: { field: its new short name }, so that what layouts say for it is kept.
          const { component, renamed } = this.components.renames(msg.component, msg.renamed);
          this.withLayouts([{ id: component.id, renamed }], () => this.components.save(component));
          this.send(c, { type: 'componentSaved', id: component.id });
        } catch (e) {
          this.send(c, { type: 'error', message: `component not saved: ${e.message}` });
        }
        break;
      case 'deleteComponent':
        if (!c.local) return this.send(c, { type: 'error', message: COMPONENTS_HERE });
        try {
          this.layouts?.ready(true); // where it is used must be known
          const id = String(msg.id ?? ''), users = this.layouts?.list().filter((l) => l.gauges.some((g) => g.type === 'component' && g.options.component === id)) ?? [];
          if (users.length) throw new Error(`this component is on ${users.map((l) => `"${l.name}"`).join(', ')}: take it off there first`);
          this.components.delete(id);
        } catch (e) {
          this.send(c, { type: 'error', message: e.message });
        }
        break;
      case 'restoreComponents': // the editor: those that came with CockpitCast, as they came. ids: which
        if (!c.local) return this.send(c, { type: 'error', message: COMPONENTS_HERE });
        try {
          const ids = [].concat(msg.ids ?? []);
          const all = this.components.defaults().filter((d) => ids.includes(d.id)).map((d) => ({ id: d.id, renamed: this.components.renames(d).renamed }));
          this.withLayouts(all, () => this.components.restore(ids));
        } catch (e) {
          this.send(c, { type: 'error', message: e.message });
        }
        break;
      case 'recordControls': // the editor: tell which switches move in the cockpit
        if (!c.local) return this.send(c, { type: 'error', message: 'switches can be found this way only on the sim PC' });
        c.recording = !!msg.on;
        this.recordingChanged();
        break;
      case 'unsubscribeData':
        c.data = null;
        this.values?.drop(c);
        this.dataWantedChanged();
        break;
      case 'saveLayout':
        if (!this.layouts) return this.send(c, { type: 'error', message: 'layouts not available' });
        try {
          const layout = this.layouts.validate(msg.layout), saved = this.layouts.save(this.components?.named(layout) ?? layout);
          this.send(c, { type: 'layoutSaved', id: saved.id });
        } catch (e) {
          this.send(c, { type: 'error', message: `layout not saved: ${e.message}` });
        }
        break;
      case 'deleteLayout':
        try {
          const id = String(msg.id ?? ''), uses = this.screens?.usesOf(id) ?? [], layout = this.layouts?.list().find((l) => l.id === id);
          if (layout && uses.length) throw new Error(`"${layout.name ?? id}" is on ${uses.join(', ')}: choose something else there in Screens, and save, before you delete it`);
          this.layouts?.delete(id);
        } catch (e) {
          this.send(c, { type: 'error', message: e.message });
        }
        break;
      case 'orderLayouts':
        try {
          this.layouts?.order(msg.ids);
        } catch (e) {
          this.send(c, { type: 'error', message: `layouts not sorted: ${e.message}` });
        }
        break;
      case 'restoreLayouts': // the editor: those that came with CockpitCast, as they came; people's own stay
        try {
          this.send(c, { type: 'layoutsRestored', ...this.layouts.restoreAll() });
        } catch (e) {
          this.send(c, { type: 'error', message: `layouts not put back: ${e.message}` });
        }
        break;
      case 'installUpdate': // the update banner in the editor or monitor; pages on this PC only
        if (!isLoopback(c.addr)) this.send(c, { type: 'error', message: 'updates can be installed only from the sim PC' });
        else if (this.onInstallUpdate) this.onInstallUpdate().catch((e) => this.send(c, { type: 'error', message: `update failed: ${e.message}` }));
        break;
      case 'setLocalScreens': // the editor's Screens tab: on/off ("on") and the mode ("onTop"); Settings: knobs. Sim PC only
        if (!c.local) this.send(c, { type: 'error', message: 'screens on the sim PC can be changed only on the sim PC' });
        else this.onSetLocalScreens?.(msg);
        break;
      case 'checkUpdate': // Settings' "Check for updates"; pages on this PC only
        if (!isLoopback(c.addr)) this.send(c, { type: 'error', message: 'updates can be checked only on the sim PC' });
        else this.onCheckUpdate?.();
        break;
      case 'setUpdateBeta': // the monitor's "beta versions" switch; pages on this PC only
        if (!isLoopback(c.addr)) this.send(c, { type: 'error', message: 'beta versions can be switched only on the sim PC' });
        else this.onSetUpdateBeta?.(!!msg.on);
        break;
      case 'press': { // a button on a CockpitCast screen: { event: 'AS1000_PFD_SOFTKEYS_3' }, or { events: [...] } of one touch
        const all = [].concat(msg.events ?? msg.event), page = all.find(isPage), rest = page === undefined ? all : all.filter((e) => !isPage(e));
        const refuse = (why) => this.send(c, { type: 'pressRefused', event: eventName(all[0]), message: why });
        if (this.justTurned(c)) break;
        if (rest.length) {
          const why = this.control ? this.control.press(c, page === undefined ? msg.events ?? msg.event : rest) : 'pressing cockpit controls is not available';
          // Quietly dropped when pressed too fast (a knob turned quickly): the next press gets through.
          if (why && why !== 'too many presses') refuse(why);
        }
        const why = page === undefined ? null : this.turnPage(c, page.slice(PAGE.length));
        if (why) refuse(why);
        break;
      }
      case 'hold': { // a control held down on a component: { id, down: [events], up: [events] }
        if (this.justTurned(c)) break;
        const why = [].concat(msg.down, msg.up).some(isPage) ? 'This button goes to a page and also has something under "When let go". Remove that: only one of the two works.' : this.control ? this.control.hold(c, msg) : 'pressing cockpit controls is not available';
        if (why && why !== 'too many presses') this.send(c, { type: 'pressRefused', event: eventName(msg.down?.[0]), message: why });
        break;
      }
      case 'release': // and let go
        this.control?.release(c, msg);
        break;
      case 'stopVideo': // a WebRTC video this page shows no longer
        this.webrtc?.stop(c, msg.id);
        break;
      case 'pointer': { // a finger on a display that takes touches: { display, kind: 'down' | 'move' | 'up' | 'cancel', x, y }
        if (msg.kind === 'down' && this.justTurned(c)) break;
        const why = this.control ? this.control.pointer(c, msg) : 'pressing cockpit controls is not available';
        if (why && why !== 'too many presses' && msg.kind === 'down') this.send(c, { type: 'pressRefused', event: 'touch', message: why });
        break;
      }
      case 'zoom': { // two fingers there, moved apart or together: { display, steps, x, y }
        const why = this.control ? this.control.zoom(c, msg) : 'pressing cockpit controls is not available';
        if (why && why !== 'too many presses') this.send(c, { type: 'pressRefused', event: 'zoom', message: why });
        break;
      }
      case 'setControl': // Settings' "Press cockpit controls from CockpitCast screens"; pages on this PC only
        if (!c.local) this.send(c, { type: 'error', message: 'pressing cockpit controls can be switched on only on the sim PC' });
        else this.control?.setEnabled(!!msg.on);
        break;
      case 'setControlAllowAll': // Settings' "Allow all devices"; pages on this PC only
        if (!c.local) this.send(c, { type: 'error', message: 'devices can be allowed to press cockpit controls only on the sim PC' });
        else this.control?.setAllowAll(!!msg.on);
        break;
      case 'setEfbPopOut': // Settings' "Pop out the EFB automatically"; pages on this PC only
        if (!c.local) this.send(c, { type: 'error', message: 'the EFB pop-out can be changed only on the sim PC' });
        else this.efb?.setPopOut(!!msg.on);
        break;
      case 'setEfbApps': // Settings' "Apps on the EFB"; pages on this PC only
        if (!c.local) this.send(c, { type: 'error', message: 'the EFB pop-out can be changed only on the sim PC' });
        else this.efb?.setApps(msg.size);
        break;
      case 'setScreens':
        try {
          this.screens?.setAssignments(msg.screens, msg.aircraft, msg.held ?? (c.sawDefaults || undefined));
          this.send(c, { type: 'screensSaved' });
        } catch (e) {
          this.send(c, { type: 'error', message: `Screens not saved: ${e.message}` });
        }
        c.sawDefaults = this.screens?.held;
        break;
      default:
        this.send(c, { type: 'error', message: `unknown message type '${eventName(msg.type)}'` });
    }
  }

  /// A button that shows another layout on the screen it is on ('': what the screen shows normally). It changes nothing in
  /// the sim, so any device that shows the screen may press it. Returns why not, or null.
  turnPage(c, layout) {
    if (c.kind === 'editor') return 'A page button works on a screen: here it turns nothing.';
    if (!c.screen) return 'This device shows one layout or display of its own choice, not a screen. Choose a screen on it, then page buttons work.';
    return this.showLayout(c.screen, layout);
  }

  /// The same for any screen (the tray menu). Returns why not, or null.
  showLayout(screen, layout) {
    const shown = () => JSON.stringify(this.screens?.list().find((s) => s.id === screen)?.show), before = shown();
    const why = this.screens?.turnPage(screen, layout) ?? null;
    if (shown() !== before) this.turned.set(screen, Date.now()); // (not for the button of the page that is there already)
    return why;
  }

  /// The second tap of a double tap on a page button lands on whatever the new page has there: it presses nothing, and
  /// turns no page.
  justTurned(c) {
    return Date.now() - (this.turned.get(c.screen) ?? 0) < TURN_MS;
  }

  /// Pause or resume an app: a paused app gets no frames and no gauge data, so nothing is captured or
  /// read from the sim for it alone. The app shows "Paused". Remembered (device and window) on this PC.
  setPaused(c, on, remember) {
    if (c.paused === on) return;
    c.paused = on;
    if (remember && c.key) this.savedPaused.change(() => (on ? this.paused.add(c.key) : this.paused.delete(c.key)));
    log.info(`client #${c.id}${c.name ? ` "${c.name}"` : ''}${c.window ? ` ${c.window}` : ''} ${on ? 'paused' : 'resumed'}`);
    this.send(c, { type: 'paused', paused: on });
    this.wantedChanged(); // (resumed: the picture comes at the next look at the display; the one kept here can be an old one)
    this.dataWantedChanged();
  }

  /// Connected display apps, one row per app window (not the CockpitCast window). An app's settings page
  /// is a mark on its row; connections that have not said hello yet are left out.
  apps() {
    const named = [...this.clients].filter((c) => c.name && (c.kind === 'app' || c.kind === 'settings'));
    const dev = (c) => c.device ?? c.addr;
    const settings = new Set(named.filter((c) => c.kind === 'settings').map(dev));
    const appDevs = new Set(named.filter((c) => c.kind === 'app').map(dev));
    // A settings page alone (no window of that app connected) still shows as a row.
    return named.filter((c) => c.kind === 'app' || !appDevs.has(dev(c))).map((c) => ({
      settingsOpen: c.kind === 'app' && settings.has(dev(c)),
      id: c.id,
      name: c.device ?? c.name,
      window: c.window ?? null,
      kind: c.kind,
      shows: c.shows ?? null,
      screen: c.screen ?? null, // the id of the screen it shows
      address: c.addr,
      version: c.appVersion ?? null,
      platform: c.platform ?? null,
      paused: c.paused,
      displays: [...c.subs.keys()],
      gauges: !!c.data,
      fps: Math.round(c.fps * 10) / 10,
      connectedSec: Math.round((Date.now() - c.since) / 1000),
      canPause: c.kind === 'app',
      // Pressing cockpit controls: true/false for this device, null for an app too old to send its id.
      control: c.kind !== 'app' ? null : c.deviceId ? this.control?.deviceAllowed(c.deviceId) ?? false : null,
    }));
  }

  appsInfo() {
    let apps = 0, paused = 0, pages = 0;
    for (const c of this.clients) {
      if (c.kind === 'app' && c.name) {
        apps++;
        if (c.paused) paused++;
      } else if (c.kind === 'editor' || c.kind === 'monitor') pages++;
    }
    return { apps, paused, pages };
  }

  appsChanged() {
    clearTimeout(this.appsSoon);
    this.appsSoon = setTimeout(() => this.sendApps(), 100);
  }

  /// To the monitor pages that watch the list (all of them, or one).
  sendApps(only = null) {
    const now = Date.now();
    for (const c of this.clients) {
      const dt = (now - (c.countAt ?? c.since)) / 1000;
      if (dt >= 1.5) {
        c.fps = (c.sent - c.lastCount) / dt;
        c.lastCount = c.sent;
        c.countAt = now;
      }
    }
    const watchers = only ? [only] : [...this.clients].filter((c) => c.watchApps);
    if (!watchers.length) return;
    const text = JSON.stringify({ type: 'apps', list: this.apps(), ...this.appsInfo() });
    for (const w of watchers) if (w.ws.readyState === 1) w.ws.send(text);
  }

  /// Setup mode: an editor or monitor page is open and visible (it watches the catalog or displays).
  /// Otherwise only client screens are served (streaming).
  setupInfo() {
    let editors = 0, monitors = 0;
    for (const c of this.clients) {
      if (c.name === 'Layout editor' && c.catalog) editors++;
      if (c.name === 'Debug monitor' && c.subs.size) monitors++;
    }
    return { editors, monitors };
  }

  catalogViewersChanged() {
    let n = 0;
    for (const c of this.clients) if (c.catalog) n++;
    this.catalog?.setViewers(n);
  }

  // Send the latest frame of a display to a client, respecting its fps cap and socket backlog.
  trySend(c, id) {
    if (c.paused) return;
    const s = c.subs.get(id);
    const d = this.hub.get(id);
    if (!s || s.videoOn || !d?.frame || d.seq === s.lastSeq || s.timer) return;
    // 0.8 tolerance: frames from the sim arrive unevenly; only hold back frames that are clearly
    // early, otherwise a source running below the cap gets extra delay for nothing.
    const wait = s.lastSentAt + (0.8 * 1000) / s.maxFps - Date.now();
    if (wait > 0) {
      s.timer = setTimeout(() => {
        s.timer = null;
        this.trySend(c, id);
      }, wait);
      return;
    }
    if (c.ws.readyState !== 1) return;
    if (c.ws.bufferedAmount > MAX_BUFFERED) {
      c.skipped++;
      s.timer = setTimeout(() => {
        s.timer = null;
        this.trySend(c, id);
      }, 10);
      return;
    }
    c.ws.send(d.frame, { binary: true });
    s.lastSentAt = Date.now();
    s.lastSeq = d.seq;
    c.sent++;
    const delay = performance.now() - d.arrivedPerf; // time the frame waited in the host
    c.delaySum += delay;
    if (delay > c.delayMax) c.delayMax = delay;
  }

  /// One video frame of a display, to every device that watches it as video. A device starts at a
  /// keyframe, and after falling behind waits for the next one (asked for at once).
  sendVideo(id, f) {
    let msg = null;
    let changed = false;
    for (const c of this.clients) {
      const s = c.subs.get(id);
      if (!s?.video || c.ws.readyState !== 1) continue;
      if (c.paused) {
        s.synced = false; // misses frames: starts again at a keyframe when it resumes
        continue;
      }
      if (!s.synced) {
        if (!f.key) {
          this.video.requestKey(id);
          continue;
        }
        s.synced = true;
      }
      if (c.ws.bufferedAmount > VIDEO_MAX_BUFFERED) {
        s.synced = false;
        c.skipped++;
        this.video.requestKey(id);
        continue;
      }
      msg ??= encodeClientVideo(id, f.width, f.height, f.number, Date.now(), f.key, f.data);
      c.ws.send(msg, { binary: true });
      c.sent++;
      if (!s.videoOn) {
        s.videoOn = true;
        changed = true;
        log.info(`client #${c.id} gets ${id} as video`);
      }
    }
    this.hub.putVideo(id, f.width, f.height);
    if (changed) this.wantedChanged(); // JPEG frames no longer needed for it
  }

  /// The encoder of a display started again (new stream: wait for its keyframe), or stopped (JPEG frames
  /// until it is back), or cannot work on this PC (JPEG frames from now on).
  videoState(id, state) {
    let changed = false;
    for (const c of this.clients) {
      const s = c.subs.get(id);
      if (!s?.video) continue;
      s.synced = false;
      if (state === 'starting' || state === 'running') continue;
      if (state === 'failed') s.video = false;
      if (s.videoOn) {
        s.videoOn = false;
        s.lastSeq = -1; // also the same JPEG picture as before the video. Not at once: the one kept here can be an old one
        changed = true;
      }
    }
    if (changed) this.wantedChanged();
  }

  // Gauge data: how often it is read from the sim: 0 (no client is subscribed), 2 a second, or 60: every frame.
  dataWantedChanged() {
    this.values?.update((c) => c.data && !c.paused);
    for (const c of this.clients) if (c.data) this.sendValueErrors(c);
    const hz = Math.max(0, ...[...this.clients].map((c) => (c.data && !c.paused ? c.data.maxHz : 0))), wanted = hz > 2 ? 60 : hz && 2;
    if (wanted === this.dataWanted) return;
    this.dataWanted = wanted;
    this.onDataWanted(wanted);
  }

  /// New gauge values (array in SIMVARS order): send to each subscribed client at its rate.
  pushData(values) {
    let text = null, base = null; // rounded once for all clients
    const now = Date.now();
    this.values?.frame(values);
    for (const c of this.clients) {
      if (!c.data || c.paused || c.ws.readyState !== 1) continue;
      if (now - c.data.lastAt < (0.8 * 1000) / c.data.maxHz) continue;
      if (c.ws.bufferedAmount > 256 * 1024) continue; // backed up: skip, the next sample replaces it
      base ??= values.map(round3);
      if (c.data.vars.length) c.ws.send(JSON.stringify({ type: 'data', t: now, v: [...base, ...c.data.vars.map((f) => round5(this.values.get(f)))] }));
      else c.ws.send((text ??= JSON.stringify({ type: 'data', t: now, v: base })));
      c.data.lastAt = now;
    }
  }

  broadcastLayouts() {
    this.layoutsTold = JSON.stringify(this.layoutsMessage());
    this.broadcast(null, this.layoutsTold);
  }

  /// Another aircraft is loaded, or more of its controls are known: the layouts again, if a component on them has other
  /// controls in it (the screens draw what they get anew).
  cockpitChanged() {
    this.components.setCockpit(this.simValues.fitted);
    for (const c of this.clients) if (c.components) this.sendCockpit(c);
    if (JSON.stringify(this.layoutsMessage()) !== this.layoutsTold) this.broadcastLayouts();
  }

  /// To the editor: it draws the components of the loaded aircraft too, and tells which of their controls is used now.
  sendCockpit(c) {
    const { aircraft, controls, all } = this.simValues?.fitted ?? {};
    this.send(c, { type: 'cockpit', aircraft: aircraft ?? null, controls: [...(controls ?? [])], all: !!all });
  }

  layoutsMessage() {
    const layouts = this.layouts?.list() ?? [];
    return { type: 'layouts', layouts: this.components?.expand(layouts) ?? layouts };
  }

  /// Changes components (change()) whose fields get other short names, [{ id, renamed }], and what the layouts say for
  /// them: both, or nothing. The components first: they know the names of before, so layouts that are not written after
  /// all still say it for the right field (ComponentStore.named).
  withLayouts(list, change) {
    const { components } = this, before = [components.list(), components.defaultsSeen];
    if (list.some(({ renamed }) => Object.keys(renamed).length)) this.layouts?.ready(true);
    change();
    try { this.layouts?.renameFields(list); } catch (e) {
      try { components.persist(...before); } catch (x) { log.warn(`a component could not be put back: ${x.message}`); }
      throw e;
    }
  }

  sendComponents(c) {
    this.send(c, { type: 'components', components: this.components.list(), readyMade: this.components.readyMade() });
  }

  /// Which of a screen's values do not work, and why: a wrong formula, or a name the sim does not know. Told when it is
  /// not what the screen was told last, also when there are none any more.
  sendValueErrors(c) {
    const errors = { ...this.values?.errors(c), ...c.data.errors }, text = JSON.stringify(errors);
    if (text === c.sentErrors) return;
    c.sentErrors = text;
    this.send(c, { type: 'dataErrors', errors });
  }

  recordingChanged() {
    this.simValues?.setRecording([...this.clients].some((c) => c.recording));
  }

  broadcastScreens(screens) {
    if (this.screens?.held) for (const c of this.clients) c.sawDefaults = true;
    this.broadcast({ type: 'screens', screens, ...(this.screens?.extra() ?? {}) });
  }

  // Which displays anyone is watching, with the highest fps asked for. Drives capture on demand.
  wanted() {
    const m = new Map();
    for (const c of this.clients) if (!c.paused) for (const [id, s] of c.subs) if (!s.videoOn) m.set(id, Math.max(m.get(id) ?? 0, s.maxFps));
    return m;
  }

  // Which displays devices watch as video, with the highest fps asked for.
  videoWanted() {
    const m = new Map();
    for (const c of this.clients) if (!c.paused) for (const [id, s] of c.subs) if (s.video) m.set(id, Math.max(m.get(id) ?? 0, s.maxFps));
    for (const [id, fps] of this.webrtc?.wanted() ?? []) m.set(id, Math.max(m.get(id) ?? 0, fps));
    return m;
  }

  wantedChanged() {
    this.onWanted(this.wanted(), this.deviceDisplays());
    this.video?.setWanted(this.videoWanted());
  }

  /// Displays shown as pictures by devices and local screens: not the editor's pages.
  deviceDisplays() {
    const out = new Set();
    for (const c of this.clients) if (!c.paused && (c.kind === 'app' || c.kind === 'local')) for (const id of c.subs.keys()) out.add(id);
    return out;
  }

  /// Whether this connection's presses would go through (apps grey their buttons out when not).
  sendControl(c) {
    if (this.control && c.name) this.send(c, { type: 'control', ...this.control.stateFor(c) });
  }

  send(c, obj) {
    if (c.ws.readyState === 1) c.ws.send(JSON.stringify(obj));
  }

  broadcast(obj, text = JSON.stringify(obj)) {
    for (const c of this.clients) if (c.ws.readyState === 1) c.ws.send(text);
  }

  broadcastStatus() {
    this.broadcast({ type: 'status', ...this.getStatus() });
  }

  fullStatus() {
    return {
      host: os.hostname(),
      version: this.version,
      protocol: PROTOCOL_VERSION,
      port: this.port,
      ...this.getStatus(),
      ...this.getDetail(),
      displays: this.hub.list(),
      clients: [...this.clients].map((c) => ({
        id: c.id,
        name: c.name,
        kind: c.kind,
        device: c.device ?? null,
        window: c.window ?? null,
        paused: c.paused,
        address: c.addr,
        subscriptions: [...c.subs.entries()].map(([id, s]) => ({ display: id, maxFps: s.maxFps, video: s.video ? (s.videoOn ? 'on' : 'waiting') : false })),
        gaugeData: c.data ? { maxHz: c.data.maxHz } : null,
        framesSent: c.sent,
        framesSkipped: c.skipped,
        hostDelayMs: { avg: c.sent ? round1(c.delaySum / c.sent) : 0, max: round1(c.delayMax) },
      })),
    };
  }

  close() {
    clearInterval(this.appsTimer);
    clearInterval(this.pingTimer);
    clearInterval(this.touchTimer);
    clearTimeout(this.appsSoon);
    for (const c of this.clients) c.ws.terminate();
    this.wss?.close();
    this.http?.close();
  }
}

/// No Origin (apps, tools) or one naming this host (our own pages). Browsers always send Origin for
/// WebSocket and cross-site requests, so a page from elsewhere is refused. The name the page used must
/// also be one of this PC's own: a site that points its own name at this PC (DNS rebinding) sends a
/// matching Origin and Host, but not one of these names.
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const o = new URL(origin);
    return o.host === req.headers.host && ownName(o.hostname);
  } catch {
    return false;
  }
}

/// localhost, this PC's name (also as NAME.local) or one of its addresses.
export function ownName(hostname) {
  const h = String(hostname).toLowerCase().replace(/^\[|\]$/g, '');
  const pc = os.hostname().toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost') || h === pc || h === `${pc}.local`) return true;
  if (h === '127.0.0.1' || h === '::1') return true;
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) if (a.address.toLowerCase() === h) return true;
  }
  return false;
}

// A small JSON request body (at most 64 KB: an SDP is a few KB).
function readBody(req) {
  return new Promise((resolve, reject) => {
    let text = '';
    req.setEncoding('utf8');
    req.on('data', (d) => {
      text += d;
      if (text.length > 65536) {
        reject(Object.assign(new Error('too large'), { status: 413 }));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(text || '{}'));
      } catch {
        reject(Object.assign(new Error('bad JSON'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function isLoopback(addr = '') {
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

// A page button's event: the layout it shows comes after it (screens.mjs: turnPage()).
const PAGE = 'CC:PAGE:', isPage = (e) => typeof e === 'string' && e.startsWith(PAGE);
/// The screen a device shows, or null. (Display apps before 0.6.0-beta.5 say it only in the text for people, "screen 1: Six-pack".)
const screenOf = ({ screen, shows }) => (typeof screen === 'string' ? screen : /^screen ([A-Za-z0-9_-]{1,32})(?::|$)/.exec(shows ?? '')?.[1]) || null;
const eventName = (v) => (typeof v === 'string' ? v.slice(0, 80) : '');
const COMPONENTS_HERE = 'components can be changed only on the sim PC';
/// The address asked for; null when it is none, like "//" (which must not end the host).
function pathOf(req) {
  try { return new URL(req.url, 'http://x'); } catch { return null; }
}
const round5 = (v) => Math.round(v * 1e5) / 1e5;
function round3(v) {
  return Math.round(v * 1000) / 1000;
}

function round1(v) {
  return Math.round(v * 10) / 10;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}
