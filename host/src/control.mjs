// Pressing cockpit controls from CockpitCast screens (layout items "button" and "knob").
//
// The sim only changes when a person presses a control on a CockpitCast screen, and only when control is
// switched on in Settings (off by default). Display apps on other devices also need to be allowed, one by
// one, in the Devices section, or all at once with "Allow all devices" (off by default; a device stopped
// one by one stays stopped); pages on the sim PC itself (the editor's Test button, local screens) need not.
// A press is an event name, never code or a calculator expression (public/cockpit-events.js):
//   H-event   AS1000_PFD_SOFTKEYS_3      the hook hands it to the cockpit's instruments, the way the sim does
//                                        for a click on that control in the cockpit (displays' own keys);
//   key event K:AP_PANEL_HEADING_HOLD    a sim key event (autopilot keys, heading bug, altitude select),
//             K:AP_ALT_VAR_INC:1000      optionally with whole numbers; fired once, from one page, or over
//                                        SimConnect when the cockpit has no page (steam gauges);
//   control   B:DEICE_AIRFRAME_1:1       a switch, lever or knob of the loaded aircraft put in a position,
//   variable  L:SOME_SWITCH:2            and an aircraft's own variable; both over SimConnect (simValues.mjs);
//   action    CC:NOSE_UP, CC:NOSE_DN     CockpitCast's own: a key event chosen by the autopilot's active
//                                        vertical mode, like the G1000's NOSE UP / NOSE DN keys (below).
// A control held down (a starter, a test button) is hold() and release(): the host itself lets go when the
// screen is gone, so nothing in the cockpit stays pressed.
//
// Kept in %LOCALAPPDATA%\CockpitCast\control.json: { enabled, allowAll, devices: { <deviceId>: { name, allowed } } }

import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import '../public/cockpit-events.js';
import { makeLog } from './log.mjs';
import { NOT_READY } from './simValues.mjs';

const log = makeLog('control');
export const parseEvent = globalThis.CockpitEvents.parse;
export const DEVICE_ID = /^[A-Za-z0-9_-]{8,64}$/;
export const RATE = 60; // presses per second per connection (knobs turned fast, three sliders at once); more are dropped
const IGNORED = 'too many presses'; // dropped without telling the person

const TOUCH_RATE = 90; // finger positions per second per connection
const MAX_HOLDS = 10; // controls one connection holds down at a time
const MAX_EVENTS = 8; // events of one press or hold
const OWED_MS = 60_000; // a letting go that could not reach the sim is tried again this long

// The G1000's NOSE UP / NOSE DN keys change the target of the active vertical mode: the vertical speed
// in VS (100 ft/min a press), the speed in FLC (nose up = slower), the pitch in PIT and otherwise.
const ACTIONS = {
  'CC:NOSE_UP': (ap) => (ap?.vs ? 'AP_VS_VAR_INC' : ap?.flc ? 'AP_SPD_VAR_DEC' : 'AP_PITCH_REF_INC_UP'),
  'CC:NOSE_DN': (ap) => (ap?.vs ? 'AP_VS_VAR_DEC' : ap?.flc ? 'AP_SPD_VAR_INC' : 'AP_PITCH_REF_INC_DN'),
};

const CONTROL_OFF = 'Pressing cockpit controls is off. Switch it on in CockpitCast › Devices on the sim PC.';
const NOT_ALLOWED = 'This device may not press cockpit controls. Allow it in CockpitCast › Devices on the sim PC.';
const NO_TOUCHES = 'This display does not take touches.';
const NO_EVENT = 'not a cockpit event name';
/// The same window of the same device on another connection: its earlier one, lost without a close (Wi-Fi gone).
const sameWindow = (a, b) => a !== b && !!b.deviceId && a.deviceId === b.deviceId && a.key === b.key && a.tab === b.tab;
const NOT_CONNECTED = 'The cockpit is not connected (no flight loaded, or the Community hook is missing).';

export class Control extends EventEmitter {
  /// apMode: () => the autopilot's vertical mode ({ vs, flc, pitch }) or null (sim.mjs).
  /// cockpit: what sets switches over SimConnect (simValues.mjs, or fakeData.mjs): setInput, setLocal, keyEvent.
  constructor({ dataDir, hook, apMode = () => null, cockpit = null }) {
    super();
    this.hook = hook;
    this.cockpit = cockpit;
    this.apMode = apMode;
    this.file = dataDir ? path.join(dataDir, 'control.json') : null;
    this.enabled = false;
    this.allowAll = false; // devices never allowed or stopped one by one may press
    this.devices = {};
    this.touching = new Map(); // display id -> the connection whose finger is down on it
    this.holding = new Map(); // connection -> Map(its id for a control held down -> { ups: the events that let go, aircraft })
    this.owed = []; // [{ event, aircraft, until }]: events that let go and could not reach the sim yet
    cockpit?.on?.('ready', () => this.payOwed());
    try {
      if (this.file && fs.existsSync(this.file)) {
        const j = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        this.enabled = j.enabled === true;
        this.allowAll = j.allowAll === true;
        for (const [id, d] of Object.entries(j.devices ?? {})) {
          if (DEVICE_ID.test(id)) this.devices[id] = { name: String(d?.name ?? '').slice(0, 64), allowed: d?.allowed === true };
        }
      }
    } catch (e) {
      log.warn(`cannot read ${this.file} (${e.message}); control stays off`);
    }
  }

  save() {
    if (!this.file) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify({ enabled: this.enabled, allowAll: this.allowAll, devices: this.devices }, null, 2));
    } catch (e) {
      log.warn(`cannot save ${this.file}: ${e.message}`);
    }
  }

  setEnabled(on) {
    if (this.enabled === !!on) return;
    this.enabled = !!on;
    this.dropRefused();
    this.save();
    log.info(`pressing cockpit controls from CockpitCast screens: ${this.enabled ? 'on' : 'off'}`);
    this.emit('change');
  }

  /// Let every device press, except those stopped one by one in Devices.
  setAllowAll(on) {
    if (this.allowAll === !!on) return;
    this.allowAll = !!on;
    this.dropRefused();
    this.save();
    log.info(`all devices ${this.allowAll ? 'may' : 'may not'} press cockpit controls, unless set one by one`);
    this.emit('change');
  }

  /// Allow or stop a display app's device (by the id the app sends with hello).
  setAllowed(deviceId, name, on) {
    if (!DEVICE_ID.test(deviceId ?? '')) throw new Error('this app is too old to press cockpit controls: update it');
    this.devices[deviceId] = { name: String(name ?? '').slice(0, 64), allowed: !!on };
    this.dropRefused();
    this.save();
    log.info(`device "${name}" ${on ? 'may' : 'may not'} press cockpit controls`);
    this.emit('change');
  }

  /// May this connection press controls? { local, deviceId } from the client server.
  allowed(c) {
    // From other devices only display apps and browsers (kind 'app'): those are listed in Devices, so
    // they can be stopped there. An editor or 'local' page from another device never presses.
    return c.local || (c.kind === 'app' && this.deviceAllowed(c.deviceId));
  }

  /// A device's own choice when it has one, else "Allow all devices". No id (an old app): never.
  deviceAllowed(deviceId) {
    if (!DEVICE_ID.test(deviceId ?? '')) return false;
    return this.devices[deviceId]?.allowed ?? this.allowAll;
  }

  /// What a connection is told: whether its presses would go through, and why not.
  stateFor(c) {
    const allowed = this.allowed(c);
    return { enabled: this.enabled, allowed, reason: !this.enabled ? 'off' : !allowed ? 'device' : null };
  }

  /// A press from a connection: an event, or a list of those that belong to one touch. Returns null when it went to
  /// the cockpit, else why not (a message for people).
  press(c, names) {
    const events = [].concat(names).slice(0, MAX_EVENTS + 1).map(parseEvent);
    if (!events.length || events.length > MAX_EVENTS || events.includes(null)) return NO_EVENT;
    return this.refuses(c) ?? events.map((e) => this.fire(e)).find(Boolean) ?? null;
  }

  /// Why this connection may not press now, or null. Counts as one press.
  refuses(c) {
    if (!this.enabled) return CONTROL_OFF;
    if (!this.allowed(c)) return NOT_ALLOWED;
    const now = Date.now();
    const r = (c.pressRate ??= { at: now, n: 0 });
    if (now - r.at >= 1000) Object.assign(r, { at: now, n: 0 });
    return ++r.n > RATE ? IGNORED : null;
  }

  fire(e) {
    if (e.kind === 'B' || e.kind === 'L') return this.cockpit ? (e.kind === 'B' ? this.cockpit.setInput(e) : this.cockpit.setLocal(e)) : NOT_CONNECTED;
    if (e.kind === 'H') return this.hook.sendHEvent(e.name) ? null : NOT_CONNECTED;
    if (e.kind === 'CC' && !Object.hasOwn(ACTIONS, e.name)) return NO_EVENT;
    const [name, values] = e.kind === 'CC' ? [ACTIONS[e.name](this.apMode()), []] : [e.name, e.values];
    if (values.length < 2 && this.hook.sendKEvent(name, values[0] ?? 0)) return null;
    return this.cockpit ? this.cockpit.keyEvent(name, values) : NOT_CONNECTED;
  }

  /// A control held down: { id, down: [events], up: [events] }. "up" is sent on release(), and also when the
  /// connection is lost or loses its permission.
  hold(c, { id, down, up }) {
    const list = (l) => (Array.isArray(l) && l.length <= MAX_EVENTS ? l.map(parseEvent) : [null]);
    const downs = list(down), ups = list(up);
    if (typeof id !== 'string' || id.length > 80 || [...downs, ...ups].includes(null)) return NO_EVENT;
    const why = this.refuses(c);
    if (why) return why;
    this.release(c, { id });
    // What it held on its earlier connection: the same control stays down, under this finger now; any other is let go.
    for (const old of [...this.holding.keys()]) {
      if (!sameWindow(old, c)) continue;
      const held = this.holding.get(old).get(id), same = JSON.stringify(held?.ups) === JSON.stringify(ups);
      if (same) this.holding.get(old).delete(id);
      this.releaseAll(old);
      this.holding.delete(old);
      if (!same) continue;
      this.holding.set(c, (this.holding.get(c) ?? new Map()).set(id, held));
      return null;
    }
    const mine = this.holding.get(c) ?? new Map();
    if (mine.size >= MAX_HOLDS) return IGNORED;
    this.holding.set(c, mine.set(id, { ups, aircraft: this.cockpit?.aircraft }));
    const whys = downs.map((e) => this.fire(e));
    if (whys.length && whys.every(Boolean)) this.forget(c, id); // nothing went down: there is nothing to let go
    return whys.find(Boolean) ?? null;
  }

  forget(c, id) {
    const mine = this.holding.get(c);
    mine.delete(id);
    if (!mine.size) this.holding.delete(c);
  }

  /// It is let go. Needs no permission: what is held was allowed.
  release(c, { id }) {
    const held = this.holding.get(c)?.get(id);
    if (!held) return;
    this.forget(c, id);
    for (const event of held.ups) this.letUp({ event, aircraft: held.aircraft, until: Date.now() + OWED_MS });
  }

  /// Lets go of what was pressed. In another aircraft it was not pressed: its switches stay as they are.
  letUp(owed) {
    const { event, aircraft } = owed;
    // (Pressed before its name was known: it is this one.)
    if ((event.kind === 'B' || event.kind === 'L') && aircraft && aircraft !== this.cockpit?.aircraft) return;
    if (this.fire(event) === NOT_READY) this.owed.push(owed);
  }

  releaseAll(c) {
    for (const id of [...(this.holding.get(c)?.keys() ?? [])]) this.release(c, { id });
  }

  /// The controls of the aircraft are known (again): what could not be let go is let go now.
  payOwed() {
    const owed = this.owed;
    this.owed = [];
    for (const o of owed) if (Date.now() < o.until) this.letUp(o);
  }

  /// CockpitCast closes: nothing stays pressed.
  close() {
    for (const c of [...this.holding.keys()]) this.releaseAll(c);
    for (const display of [...this.touching.keys()]) this.letGo(display);
  }

  /// A finger on a display that takes touches (the G3000's touch controllers, the sim's EFB):
  /// { display, kind, x, y }, x and y 0-1 within it. The same permission as a press. Returns null when it
  /// went to the cockpit, else why not. One finger per display at a time: the first one down holds it.
  pointer(c, { display, kind, x, y }) {
    const inside = (v) => typeof v === 'number' && v >= 0 && v <= 1;
    if (typeof display !== 'string' || !['down', 'move', 'up', 'cancel'].includes(kind) || !inside(x) || !inside(y)) return 'not a touch';
    const holder = this.touching.get(display);
    if (kind !== 'down') {
      if (holder !== c) return IGNORED;
      // Lifting the finger needs no check: without permission it is off already (dropRefused).
      if (kind !== 'move') {
        this.touching.delete(display);
        return this.hook.sendPointer(display, { kind, x, y }) ? null : NOT_CONNECTED;
      }
    }
    if (!this.enabled) return CONTROL_OFF;
    if (!this.allowed(c)) return NOT_ALLOWED;
    if (!this.hook.touchable(display)) return NO_TOUCHES;
    // Its own earlier connection: that finger is not there any more.
    const itself = holder && sameWindow(holder, c);
    if (kind === 'down' && holder && holder !== c && !itself) return IGNORED;
    if (this.tooFast(c)) return IGNORED;
    if (kind === 'down' && itself && holder !== c) this.letGo(display);
    if (!this.hook.sendPointer(display, { kind, x, y })) return NOT_CONNECTED;
    if (kind === 'down') this.touching.set(display, c);
    return null;
  }

  /// Two fingers on a display that takes touches, moved apart (steps > 0: zoom in) or together: the mouse
  /// wheel at that place, as in the cockpit. The same permission as a finger; not while another connection has one down.
  zoom(c, { display, steps, x, y }) {
    const inside = (v) => typeof v === 'number' && v >= 0 && v <= 1;
    if (typeof display !== 'string' || !Number.isInteger(steps) || !steps || Math.abs(steps) > 10 || !inside(x) || !inside(y)) return 'not a zoom';
    if (!this.enabled) return CONTROL_OFF;
    if (!this.allowed(c)) return NOT_ALLOWED;
    if (!this.hook.touchable(display)) return NO_TOUCHES;
    if ((this.touching.get(display) ?? c) !== c || this.tooFast(c)) return IGNORED;
    return this.hook.sendZoom(display, { steps, x, y }) ? null : NOT_CONNECTED;
  }

  /// More fingers' places a second than a person makes?
  tooFast(c) {
    const now = Date.now(), r = (c.touchRate ??= { at: now, n: 0 });
    if (now - r.at >= 1000) Object.assign(r, { at: now, n: 0 });
    return ++r.n > TOUCH_RATE;
  }

  /// This connection is gone: a finger it still had on a display comes off, and what it held is let go.
  left(c) {
    this.releaseAll(c);
    for (const [display, holder] of this.touching) if (holder === c) this.letGo(display);
  }

  /// Ends a press without a click.
  letGo(display) {
    this.touching.delete(display);
    this.hook.sendPointer(display, { kind: 'cancel', x: 0, y: 0 });
  }

  /// Permission withdrawn while a finger is down: it must not click when it comes up.
  dropRefused() {
    for (const c of [...this.holding.keys()]) if (!this.enabled || !this.allowed(c)) this.releaseAll(c);
    for (const [display, holder] of this.touching) if (!this.enabled || !this.allowed(holder)) this.letGo(display);
  }

  /// The connections with a finger down now, or a control held.
  holders() {
    return new Set([...this.touching.values(), ...this.holding.keys()]);
  }

  status() {
    return { enabled: this.enabled, allowAll: this.allowAll };
  }
}
