// WebSocket endpoint /hook for the Community hook running inside the sim's instrument pages.
// See docs/protocol.md section 3.
//
// Every instrument page connects and reports which instruments it holds ('instruments' event, used by the
// display registry and the instrument log). The host answers with the display table (instrument key ->
// display id + marker colours). Pages that hold a display in that table paint its marker and report where it
// sits in the page's texture (read point and crop, in texture pixels).

import { EventEmitter } from 'node:events';
import { WebSocketServer } from 'ws';
import { makeLog } from './log.mjs';

const log = makeLog('hook');
const KEY = /^[a-z0-9_.:-]{1,80}(#\d{1,2})?$/;
const PANEL = /^[a-z0-9_-]{1,40}$/; // the cockpit panel an instrument is on ("vcockpit10")
const bare = (key) => key.split(/[#@]/)[0]; // the hook looks for <key>@<panel>, then <key>, then <key> without its #<n>

export class HookServer extends EventEmitter {
  constructor({ registry }) {
    super();
    this.registry = registry;
    this.pages = new Set(); // { ws, name, displays: Map(id -> layout) }
    this.layouts = new Map(); // id -> latest layout from any page (kept after the page goes away)
    this.efb = { popOut: false, ids: new Set() };
    this.efbState = null; // the last 'efb' event, as text
    this.owners = new Map(); // display id -> the page that stands for it, when several hold it
    this.pressed = new Map(); // display id -> the page with a finger down on it
    this.wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 256 * 1024 });
    this.wss.on('connection', (ws, req) => this.onPage(ws, req));
    registry.on('change', () => this.sendTable());
  }

  onPage(ws, req) {
    ws.on('error', () => {}); // (also while it is closed: a bad frame then must not end the host)
    const addr = req.socket.remoteAddress;
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(addr)) return ws.close(1008, 'local only');
    const page = { ws, displays: new Map(), name: null, version: null, brightness: {} };
    this.pages.add(page);
    // At first the whole table, so that it paints before it has said what it holds.
    try {
      ws.send(JSON.stringify({ type: 'displays', table: this.registry.hookTable() }));
    } catch {}
    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      let msg;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (msg.type === 'hello') {
        page.name = String(msg.page ?? '').slice(0, 200);
        page.version = msg.version ? String(msg.version).slice(0, 40) : null;
        this.emit('status');
      } else if (msg.type === 'layout') this.onLayout(page, msg);
      else if (msg.type === 'instruments') this.onInstruments(msg, page);
      else if (msg.type === 'brightness') this.onBrightness(page, msg);
      else if (msg.type === 'efb') {
        page.efb = { external: msg.external === true, popped: msg.popped === true, w: int(msg.w), h: int(msg.h) };
        this.efbChanged();
      }
    });
    ws.on('close', () => {
      this.pages.delete(page);
      for (const [id, p] of this.pressed) if (p === page) this.pressed.delete(id);
      for (const p of this.pages) this.sendEfb(p);
      if (page.efb) this.efbChanged();
      if (Object.keys(page.brightness).length) this.emit('brightness', this.brightness());
      if (page.displays.size) log.info(`page closed: ${[...page.displays.keys()].join(', ')}`);
      this.emit('status');
    });
  }

  /// Each page that has said what it holds gets the entries of its own instruments, when they changed. (The whole
  /// table grows with every aircraft ever loaded, and a new cockpit adds its displays one by one.)
  sendTable(pages = this.pages) {
    const table = Object.entries(this.registry.hookTable()).map((entry) => ({ entry, key: bare(entry[0]) }));
    for (const p of pages) {
      if (!p.holds) continue;
      const msg = JSON.stringify({ type: 'displays', table: Object.fromEntries(table.filter((e) => p.holds.has(e.key)).map((e) => e.entry)) });
      if (msg === p.table) continue;
      p.table = msg;
      try {
        p.ws.send(msg);
      } catch {}
    }
  }

  /// The page that stands for a display: the one that held it first, as long as it does. Two pages may hold
  /// the same one (a tablet for each pilot): touching or popping out both would do it twice.
  owner(id) {
    const now = this.owners.get(id);
    if (now && this.pages.has(now) && now.displays.has(id)) return now;
    const next = [...this.pages].find((p) => p.displays.has(id)) ?? null;
    if (next) this.owners.set(id, next);
    else this.owners.delete(id);
    return next;
  }

  /// Whether the sim's tablet is to be popped out (efb.mjs), for the page of each of these displays.
  setEfb({ popOut }, ids = []) {
    this.efb = { popOut, ids: new Set(ids) };
    for (const p of this.pages) this.sendEfb(p);
  }

  sendEfb(page) {
    if (!page.reported) return; // it keeps what it was told before a lost connection until we know what it holds
    const on = [...page.displays.keys()].some((id) => this.efb.ids.has(id) && this.owner(id) === page);
    const text = JSON.stringify({ type: 'efb', popOut: on && this.efb.popOut });
    if (text === page.efbSent) return;
    page.efbSent = text;
    try {
      page.ws.send(text);
    } catch {}
  }

  /// One state for efb.mjs: the page we popped out, else one the user did, else any.
  efbChanged() {
    const all = [...this.pages].map((p) => p.efb).filter(Boolean);
    const state = all.find((s) => s.popped) ?? all.find((s) => s.external) ?? all.at(-1) ?? { external: false, popped: false, w: 0, h: 0 };
    const text = JSON.stringify(state);
    if (text === this.efbState) return;
    this.efbState = text;
    this.emit('efb', state);
  }

  onLayout(page, msg) {
    const ids = new Set(this.registry.ids());
    const seen = new Set();
    let changed = false;
    for (const d of Array.isArray(msg.displays) ? msg.displays : []) {
      if (!ids.has(d?.id)) continue;
      seen.add(d.id);
      const layout = {
        tag: String(d.tag ?? '').slice(0, 130),
        read: { x: int(d.read?.x), y: int(d.read?.y) },
        crop: d.crop ? { w: int(d.crop.w), h: int(d.crop.h) } : null,
        texture: d.texture ? { w: int(d.texture.w), h: int(d.texture.h) } : null,
        touch: d.touch === true, // takes the mouse in the cockpit: a finger may be passed to it
        at: Date.now(),
      };
      if (layout.crop && (layout.crop.w < 16 || layout.crop.h < 16)) layout.crop = null; // hidden or collapsed
      const prev = this.layouts.get(d.id);
      if (!page.displays.has(d.id)) log.info(`page holds ${d.id} (${layout.tag})`);
      page.displays.set(d.id, layout);
      this.layouts.set(d.id, layout);
      if (!prev || !sameLayout(prev, layout)) {
        log.info(`${d.id} (${layout.tag}): texture ${fmt(layout.texture)}, display ${fmt(layout.crop)} at ${layout.read.x},${layout.read.y}${layout.touch ? ', takes touches' : ''}`);
        changed = true;
      }
    }
    // The page's list is complete: displays it no longer reports are gone from it.
    for (const id of [...page.displays.keys()]) if (!seen.has(id)) page.displays.delete(id);
    page.reported = true;
    for (const p of this.pages) this.sendEfb(p); // it may stand for a display now, or not any more
    if (changed) this.emit('layouts', this.layouts);
    this.emit('status');
  }

  onInstruments(msg, from = null) {
    const str = (v, n) => (typeof v === 'string' && v ? v.slice(0, n) : null);
    const all = Array.isArray(msg.instruments) ? msg.instruments : [];
    if (from) from.holds = new Set(all.map((i) => bare(String(i?.key ?? i?.tag ?? ''))));
    const list = all.slice(0, 64).flatMap((i) => {
      const tag = str(i?.tag, 80);
      const key = str(i?.key, 84) ?? tag;
      if (!tag || !key || !KEY.test(key) || !KEY.test(tag)) return [];
      const panel = typeof i.panel === 'string' && PANEL.test(i.panel) ? i.panel : null;
      return [{ key, tag, panel, url: str(i.url, 300), templateID: str(i.templateID, 80), identifier: str(i.identifier, 80), detail: str(i.detail, 900)?.replace(/[\x00-\x1f]/g, ' ') ?? null, w: int(i.w), h: int(i.h) }];
    });
    const texture = msg.texture ? { w: int(msg.texture.w), h: int(msg.texture.h) } : null;
    this.emit('instruments', { page: str(msg.page, 200), texture, instruments: list, from });
    if (from) this.sendTable([from]);
  }

  // The cockpit's brightness variable per display (raw sim values; see config/displays.json).
  onBrightness(page, msg) {
    const ids = new Set(this.registry.ids());
    const next = {};
    for (const [id, v] of Object.entries(msg.displays ?? {})) if (ids.has(id) && Number.isFinite(v)) next[id] = v;
    if (JSON.stringify(next) === JSON.stringify(page.brightness)) return;
    page.brightness = next;
    this.emit('brightness', this.brightness());
  }

  /// Brightness variables reported by the connected pages: display id -> raw value.
  brightness() {
    const out = {};
    for (const p of this.pages) Object.assign(out, p.brightness);
    return out;
  }

  /// Press a cockpit control: every connected page hands the H-event to its instruments (control.mjs
  /// checks the name and who pressed). Returns how many pages it went to.
  sendHEvent(name) {
    const msg = JSON.stringify({ type: 'hEvent', name });
    let n = 0;
    for (const p of this.pages) {
      try {
        p.ws.send(msg);
        n++;
      } catch {}
    }
    return n;
  }

  /// Fire a sim key event (K:<name>, with a value): once, from one page (every page would fire it again).
  /// Returns 1 when a page took it, else 0.
  sendKEvent(name, value) {
    const msg = JSON.stringify({ type: 'kEvent', name, value });
    for (const p of this.pages) {
      try {
        p.ws.send(msg);
        return 1;
      } catch {}
    }
    return 0;
  }

  /// Does this display take touches? Only one that takes the mouse in the cockpit too, in the cockpit
  /// loaded now (the hook says which).
  touchable(id) {
    return [...this.pages].some((p) => p.displays.get(id)?.touch);
  }

  /// The displays in the loaded cockpit that take touches.
  touchIds() {
    return [...this.present()].filter((id) => this.touchable(id));
  }

  /// Is this display the sim's own tablet (EFB)?
  isEfb(id) {
    return !!this.registry.get(id)?.tags.some((t) => t.startsWith('efb-tablet:'));
  }

  /// A finger on a display: { kind, x, y } to its page. The page that got "down" gets the rest too, also when
  /// it does not list the display any more. Returns whether it was sent.
  sendPointer(display, { kind, x, y }) {
    const page = kind === 'down' ? this.touchPage(display) : this.pressed.get(display);
    if (!page) return false; // none takes it, or the page with the finger is gone
    if (kind === 'down') this.pressed.set(display, page);
    else if (kind !== 'move') this.pressed.delete(display);
    return sent(page, { type: 'pointer', display, kind, x, y });
  }

  /// Two fingers that zoom there: { steps, x, y }, steps > 0 in. Returns whether it was sent.
  sendZoom(display, { steps, x, y }) {
    const page = this.touchPage(display);
    return !!page && sent(page, { type: 'zoom', display, steps, x, y });
  }

  /// The one page that gets the touches of a display: the one that stands for it, if it takes them.
  touchPage(display) {
    const takes = (p) => !!p?.displays.get(display)?.touch, owner = this.owner(display);
    return takes(owner) ? owner : [...this.pages].find(takes);
  }

  /// Displays held by connected pages right now (the cockpit that is loaded).
  present() {
    const live = new Set();
    for (const p of this.pages) for (const id of p.displays.keys()) live.add(id);
    return live;
  }

  status() {
    const versions = [...new Set([...this.pages].map((p) => p.version).filter(Boolean))];
    return { connected: this.pages.size > 0, pages: this.pages.size, displays: [...this.present()].sort(), versions };
  }

  detail() {
    return Object.fromEntries([...this.layouts].map(([id, l]) => [id, { ...l, ageSec: Math.round((Date.now() - l.at) / 1000) }]));
  }

  close() {
    for (const p of this.pages) p.ws.terminate();
    this.wss.close();
  }
}

function int(v) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 0 && n < 65536 ? n : 0;
}

function fmt(s) {
  return s ? `${s.w}x${s.h}` : '?';
}

function sameLayout(a, b) {
  return JSON.stringify([a.read, a.crop, a.texture, a.tag, a.touch]) === JSON.stringify([b.read, b.crop, b.texture, b.tag, b.touch]);
}

/// Sends a page a message; false when its connection is gone.
function sent(page, msg) {
  try {
    page.ws.send(JSON.stringify(msg));
    return true;
  } catch {
    return false;
  }
}
