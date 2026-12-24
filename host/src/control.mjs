// Pressing cockpit controls from CockpitCast screens (layout items "button" and "knob").
//
// The sim only changes when a person presses a control on a CockpitCast screen, and only when control is
// switched on in Settings (off by default). Display apps on other devices also need to be allowed, one by
// one, in the Devices section, or all at once with "Allow all devices" (off by default; a device stopped
// one by one stays stopped); pages on the sim PC itself (the editor's Test button, local screens) need not.
// A press is an event name, never code or a calculator expression:
//   H-event   AS1000_PFD_SOFTKEYS_3      the hook hands it to the cockpit's instruments, the way the sim does
//                                        for a click on that control in the cockpit (displays' own keys);
//   key event K:AP_PANEL_HEADING_HOLD    a sim key event (autopilot keys, heading bug, altitude select),
//             K:AP_ALT_VAR_INC:1000      optionally with a whole-number value; fired once, from one page;
//   action    CC:NOSE_UP, CC:NOSE_DN     CockpitCast's own: a key event chosen by the autopilot's active
//                                        vertical mode, like the G1000's NOSE UP / NOSE DN keys (below).
//
// Kept in %LOCALAPPDATA%\CockpitCast\control.json: { enabled, allowAll, devices: { <deviceId>: { name, allowed } } }

import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { makeLog } from './log.mjs';

const log = makeLog('control');
export const EVENT_NAME = /^[A-Za-z0-9_:.#-]{1,80}$/;
export const KEY_EVENT = /^K:([A-Z0-9_]{1,60})(?::(-?\d{1,7}))?$/;
export const DEVICE_ID = /^[A-Za-z0-9_-]{8,64}$/;
const RATE = 30; // presses per second per connection (knobs turned fast); more are dropped
const IGNORED = 'too many presses'; // dropped without telling the person

const TOUCH_RATE = 90; // finger positions per second per connection

// The G1000's NOSE UP / NOSE DN keys change the target of the active vertical mode: the vertical speed
// in VS (100 ft/min a press), the speed in FLC (nose up = slower), the pitch in PIT and otherwise.
const ACTIONS = {
  'CC:NOSE_UP': (ap) => (ap?.vs ? 'AP_VS_VAR_INC' : ap?.flc ? 'AP_SPD_VAR_DEC' : 'AP_PITCH_REF_INC_UP'),
  'CC:NOSE_DN': (ap) => (ap?.vs ? 'AP_VS_VAR_DEC' : ap?.flc ? 'AP_SPD_VAR_INC' : 'AP_PITCH_REF_INC_DN'),
};

const CONTROL_OFF = 'Pressing cockpit controls is off. Switch it on in CockpitCast › Devices on the sim PC.';
const NOT_ALLOWED = 'This device may not press cockpit controls. Allow it in CockpitCast › Devices on the sim PC.';
const NO_TOUCHES = 'This display does not take touches.';
const NOT_CONNECTED = 'The cockpit is not connected (no flight loaded, or the Community hook is missing).';

export class Control extends EventEmitter {
  /// apMode: () => the autopilot's vertical mode ({ vs, flc, pitch }) or null (sim.mjs).
  constructor({ dataDir, hook, apMode = () => null }) {
    super();
    this.hook = hook;
    this.apMode = apMode;
    this.file = dataDir ? path.join(dataDir, 'control.json') : null;
    this.enabled = false;
    this.allowAll = false; // devices never allowed or stopped one by one may press
    this.devices = {};
    this.touching = new Map(); // display id -> the connection whose finger is down on it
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

  /// A press from a connection. Returns null when it went to the cockpit, else why not (a message for people).
  press(c, name) {
    if (typeof name !== 'string' || !EVENT_NAME.test(name)) return 'not a cockpit event name';
    if (!this.enabled) return CONTROL_OFF;
    if (!this.allowed(c)) return NOT_ALLOWED;
    const now = Date.now();
    const r = (c.pressRate ??= { at: now, n: 0 });
    if (now - r.at >= 1000) Object.assign(r, { at: now, n: 0 });
    if (++r.n > RATE) return IGNORED;
    if (Object.hasOwn(ACTIONS, name)) return this.hook.sendKEvent(ACTIONS[name](this.apMode()), 0) ? null : NOT_CONNECTED;
    if (name.startsWith('CC:')) return 'not a cockpit event name';
    const key = name.startsWith('K:') ? KEY_EVENT.exec(name) : null;
    if (name.startsWith('K:') && !key) return 'not a cockpit event name';
    const sent = key ? this.hook.sendKEvent(key[1], key[2] === undefined ? 0 : Number(key[2])) : this.hook.sendHEvent(name);
    if (!sent) return NOT_CONNECTED;
    return null;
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
    // Its own earlier connection, lost without a close (Wi-Fi gone): that finger is not there any more.
    const itself = holder && c.deviceId && holder.deviceId === c.deviceId && holder.key === c.key && holder.tab === c.tab;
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

  /// This connection is gone: a finger it still had on a display comes off.
  left(c) {
    for (const [display, holder] of this.touching) if (holder === c) this.letGo(display);
  }

  /// Ends a press without a click.
  letGo(display) {
    this.touching.delete(display);
    this.hook.sendPointer(display, { kind: 'cancel', x: 0, y: 0 });
  }

  /// Permission withdrawn while a finger is down: it must not click when it comes up.
  dropRefused() {
    for (const [display, holder] of this.touching) if (!this.enabled || !this.allowed(holder)) this.letGo(display);
  }

  /// The connections with a finger down now.
  holders() {
    return new Set(this.touching.values());
  }

  status() {
    return { enabled: this.enabled, allowAll: this.allowAll };
  }
}
