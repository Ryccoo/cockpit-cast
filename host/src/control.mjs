// Pressing cockpit controls from CockpitCast screens (layout items "button" and "knob").
//
// The sim only changes when a person presses a control on a CockpitCast screen, and only when control is
// switched on in Settings (off by default). Display apps on other devices also need to be allowed, one by
// one, on the Status page; pages on the sim PC itself (the editor's Test button, local screens) need not.
// A press is an event name, never code or a calculator expression:
//   H-event   AS1000_PFD_SOFTKEYS_3      the hook hands it to the cockpit's instruments, the way the sim does
//                                        for a click on that control in the cockpit (displays' own keys);
//   key event K:AP_PANEL_HEADING_HOLD    a sim key event (autopilot keys, heading bug, altitude select),
//             K:AP_ALT_VAR_INC:1000      optionally with a whole-number value; fired once, from one page.
//
// Kept in %LOCALAPPDATA%\CockpitCast\control.json: { enabled, devices: { <deviceId>: { name, allowed } } }

import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { makeLog } from './log.mjs';

const log = makeLog('control');
export const EVENT_NAME = /^[A-Za-z0-9_:.#-]{1,80}$/;
export const KEY_EVENT = /^K:([A-Z0-9_]{1,60})(?::(-?\d{1,7}))?$/;
export const DEVICE_ID = /^[A-Za-z0-9_-]{8,64}$/;
const RATE = 30; // presses per second per connection (knobs turned fast); more are dropped

export class Control extends EventEmitter {
  constructor({ dataDir, hook }) {
    super();
    this.hook = hook;
    this.file = dataDir ? path.join(dataDir, 'control.json') : null;
    this.enabled = false;
    this.devices = {};
    try {
      if (this.file && fs.existsSync(this.file)) {
        const j = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        this.enabled = j.enabled === true;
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
      fs.writeFileSync(this.file, JSON.stringify({ enabled: this.enabled, devices: this.devices }, null, 2));
    } catch (e) {
      log.warn(`cannot save ${this.file}: ${e.message}`);
    }
  }

  setEnabled(on) {
    if (this.enabled === !!on) return;
    this.enabled = !!on;
    this.save();
    log.info(`pressing cockpit controls from CockpitCast screens: ${this.enabled ? 'on' : 'off'}`);
    this.emit('change');
  }

  /// Allow or stop a display app's device (by the id the app sends with hello).
  setAllowed(deviceId, name, on) {
    if (!DEVICE_ID.test(deviceId ?? '')) throw new Error('this app is too old to press cockpit controls: update it');
    this.devices[deviceId] = { name: String(name ?? '').slice(0, 64), allowed: !!on };
    this.save();
    log.info(`device "${name}" ${on ? 'may' : 'may not'} press cockpit controls`);
    this.emit('change');
  }

  /// May this connection press controls? { local, deviceId } from the client server.
  allowed(c) {
    return c.local || this.devices[c.deviceId]?.allowed === true;
  }

  /// What a connection is told: whether its presses would go through, and why not.
  stateFor(c) {
    const allowed = this.allowed(c);
    return { enabled: this.enabled, allowed, reason: !this.enabled ? 'off' : !allowed ? 'device' : null };
  }

  /// A press from a connection. Returns null when it went to the cockpit, else why not (a message for people).
  press(c, name) {
    if (typeof name !== 'string' || !EVENT_NAME.test(name)) return 'not a cockpit event name';
    if (!this.enabled) return 'Pressing cockpit controls is off. Switch it on in CockpitCast Settings on the sim PC.';
    if (!this.allowed(c)) return 'This device may not press cockpit controls. Allow it on the Status page on the sim PC.';
    const now = Date.now();
    const r = (c.pressRate ??= { at: now, n: 0 });
    if (now - r.at >= 1000) Object.assign(r, { at: now, n: 0 });
    if (++r.n > RATE) return 'too many presses';
    const key = name.startsWith('K:') ? KEY_EVENT.exec(name) : null;
    if (name.startsWith('K:') && !key) return 'not a cockpit event name';
    const sent = key ? this.hook.sendKEvent(key[1], key[2] === undefined ? 0 : Number(key[2])) : this.hook.sendHEvent(name);
    if (!sent) return 'The cockpit is not connected (no flight loaded, or the Community hook is missing).';
    return null;
  }

  status() {
    return { enabled: this.enabled };
  }
}
