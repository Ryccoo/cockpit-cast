// Pressing cockpit controls (src/control.mjs): off by default, per-device permission, names only, rate
// limit, remembered on disk. A fake hook records what would go to the cockpit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Control } from '../src/control.mjs';

function setup(t, { pages = 1 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-control-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const sent = [];
  const hook = { sendHEvent: (name) => (sent.push(name), pages), sendKEvent: (name, value) => (sent.push(`K ${name} ${value}`), pages ? 1 : 0) };
  return { dir, sent, hook, control: new Control({ dataDir: dir, hook }) };
}
const remote = (deviceId = 'tablet-0123456789', kind = 'app') => ({ local: false, deviceId, kind });
const local = () => ({ local: true, deviceId: null });

test('off by default: nothing reaches the cockpit, and the reason says where to switch it on', (t) => {
  const { control, sent } = setup(t);
  assert.match(control.press(local(), 'AS1000_PFD_SOFTKEYS_1'), /Devices/);
  assert.deepEqual(sent, []);
  assert.deepEqual(control.stateFor(local()), { enabled: false, allowed: true, reason: 'off' });
});

test('on: this PC presses at once, another device only once allowed', (t) => {
  const { control, sent } = setup(t);
  control.setEnabled(true);
  assert.equal(control.press(local(), 'AS1000_PFD_SOFTKEYS_1'), null);
  const tab = remote();
  assert.match(control.press(tab, 'AS1000_PFD_SOFTKEYS_2'), /Allow it/);
  assert.equal(control.stateFor(tab).reason, 'device');
  control.setAllowed(tab.deviceId, 'Tablet', true);
  assert.equal(control.press(tab, 'AS1000_PFD_SOFTKEYS_3'), null);
  control.setAllowed(tab.deviceId, 'Tablet', false);
  assert.notEqual(control.press(tab, 'AS1000_PFD_SOFTKEYS_4'), null);
  assert.deepEqual(sent, ['AS1000_PFD_SOFTKEYS_1', 'AS1000_PFD_SOFTKEYS_3']);
});

test('only event names: no expressions, spaces or other values', (t) => {
  const { control, sent } = setup(t);
  control.setEnabled(true);
  for (const bad of ['', 'A B', '(>K:TOGGLE_MASTER_BATTERY)', '1 (>L:x)', 'x'.repeat(81), 42, null, {}]) {
    assert.equal(control.press(local(), bad), 'not a cockpit event name', String(bad));
  }
  assert.deepEqual(sent, []);
});

test('names of built-in object properties are plain event names, not CockpitCast actions', (t) => {
  const { control, sent } = setup(t);
  control.setEnabled(true);
  for (const name of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
    assert.equal(control.press(local(), name), null, name); // must not throw (it stopped the host)
  }
  assert.deepEqual(sent, ['__proto__', 'constructor', 'toString', 'hasOwnProperty']);
});

test('an app without a device id cannot be allowed', (t) => {
  const { control } = setup(t);
  assert.throws(() => control.setAllowed(null, 'Old app', true), /too old/);
  assert.throws(() => control.setAllowed('short', 'Bad id', true), /too old/);
});

test('at most 30 presses a second per connection', (t) => {
  const { control, sent } = setup(t);
  control.setEnabled(true);
  const c = local();
  const results = Array.from({ length: 40 }, () => control.press(c, 'AS1000_PFD_FMS_Upper_INC'));
  assert.equal(sent.length, 30);
  assert.equal(results.filter((r) => r === 'too many presses').length, 10);
  assert.equal(control.press(local(), 'AS1000_PFD_CLR'), null, 'another connection has its own limit');
});

test('no cockpit connected: the press is refused with a reason', (t) => {
  const { control } = setup(t, { pages: 0 });
  control.setEnabled(true);
  assert.match(control.press(local(), 'AS1000_PFD_CLR'), /not connected/);
});

test('the switch and the allowed devices are remembered', (t) => {
  const { control, dir, hook } = setup(t);
  control.setEnabled(true);
  control.setAllowed('tablet-0123456789', 'Tablet', true);
  const again = new Control({ dataDir: dir, hook });
  assert.equal(again.enabled, true);
  assert.equal(again.allowed(remote()), true);
  assert.equal(again.allowed(remote('phone-0123456789')), false);
});

test('key events (K:) go to the sim as a name and a whole-number value', (t) => {
  const { control, sent } = setup(t);
  control.setEnabled(true);
  assert.equal(control.press(local(), 'K:AP_MASTER'), null);
  assert.equal(control.press(local(), 'K:AP_ALT_VAR_INC:1000'), null);
  for (const bad of ['K:', 'K:ap_master', 'K:AP_MASTER:1.5', 'K:AP_MASTER:x', 'K:AP MASTER']) {
    assert.equal(control.press(local(), bad), 'not a cockpit event name', bad);
  }
  assert.deepEqual(sent, ['K AP_MASTER 0', 'K AP_ALT_VAR_INC 1000']);
});

test('NOSE UP / NOSE DN follow the autopilot vertical mode, like the G1000 keys', (t) => {
  const { dir, sent, hook } = setup(t);
  let ap = null;
  const control = new Control({ dataDir: dir, hook, apMode: () => ap });
  control.setEnabled(true);
  const press = (mode, name) => {
    ap = mode;
    assert.equal(control.press(local(), name), null);
  };
  press({ vs: true, flc: false, pitch: false }, 'CC:NOSE_UP');
  press({ vs: true, flc: false, pitch: false }, 'CC:NOSE_DN');
  press({ vs: false, flc: true, pitch: false }, 'CC:NOSE_UP');
  press({ vs: false, flc: true, pitch: false }, 'CC:NOSE_DN');
  press({ vs: false, flc: false, pitch: true }, 'CC:NOSE_UP');
  press(null, 'CC:NOSE_DN');
  assert.deepEqual(sent, [
    'K AP_VS_VAR_INC 0', 'K AP_VS_VAR_DEC 0',
    'K AP_SPD_VAR_DEC 0', 'K AP_SPD_VAR_INC 0',
    'K AP_PITCH_REF_INC_UP 0', 'K AP_PITCH_REF_INC_DN 0',
  ]);
  assert.equal(control.press(local(), 'CC:SOMETHING'), 'not a cockpit event name');
});

test('allow all devices: off by default; new devices may press, a device stopped one by one may not', (t) => {
  const { control, dir, hook } = setup(t);
  control.setEnabled(true);
  assert.equal(control.allowAll, false);
  assert.equal(control.allowed(remote()), false);
  control.setAllowAll(true);
  assert.equal(control.allowed(remote()), true);
  assert.equal(control.allowed(remote('phone-0123456789')), true);
  control.setAllowed('phone-0123456789', 'Phone', false);
  assert.equal(control.allowed(remote('phone-0123456789')), false);
  assert.equal(control.allowed(remote(null)), false); // an app too old to send its id
  // Not a display app (an editor, or a page claiming to be a local screen) from another device: never.
  assert.equal(control.allowed(remote('editor-0123456789', 'editor')), false);
  assert.equal(control.allowed(remote('local-0123456789', 'local')), false);
  assert.deepEqual(control.status(), { enabled: true, allowAll: true });
  const again = new Control({ dataDir: dir, hook });
  assert.equal(again.allowed(remote()), true);
  assert.equal(again.allowed(remote('phone-0123456789')), false);
  again.setAllowAll(false);
  assert.equal(again.allowed(remote()), false);
});

test('a touch: only on a display that takes touches, with the same permission as a press', (t) => {
  const sent = [];
  const hook = { touchable: (id) => id === 'efb-tablet-ui', sendPointer: (d, p) => sent.push([d, p.kind]) };
  const control = new Control({ dataDir: null, hook });
  const pc = { local: true }, tab = { local: false, kind: 'app', deviceId: 'tablet-1234' };
  const down = { display: 'efb-tablet-ui', kind: 'down', x: 0.5, y: 0.5 };
  assert.match(control.pointer(pc, down), /is off/);
  control.setEnabled(true);
  assert.equal(control.pointer(pc, down), null);
  assert.match(control.pointer(tab, down), /Allow it/);
  assert.match(control.pointer(pc, { ...down, display: 'pfd' }), /does not take touches/);
  for (const bad of [{ x: 2 }, { y: '0.5' }, { kind: 'click' }, { x: NaN }, { display: 1 }]) assert.equal(control.pointer(pc, { ...down, ...bad }), 'not a touch');
  // Moves are limited; lifting the finger always gets through.
  for (let i = 0; i < 200; i++) control.pointer(pc, { ...down, kind: 'move' });
  assert.equal(control.pointer(pc, { ...down, kind: 'move' }), 'too many presses');
  assert.equal(control.pointer(pc, { ...down, kind: 'up' }), null);
  assert.deepEqual(sent.at(-1), ['efb-tablet-ui', 'up']);
});

test('a zoom: the same permission as a touch, whole steps only, not over another finger, and limited', () => {
  const sent = [], hook = { touchable: (id) => id === 'efb', sendPointer: () => true, sendZoom: (d, z) => sent.push(z.steps) };
  const control = new Control({ dataDir: null, hook });
  const pc = { local: true }, other = { local: true }, tab = { local: false, kind: 'app', deviceId: 'tablet-1234' };
  const z = { display: 'efb', steps: 1, x: 0.5, y: 0.5 };
  assert.match(control.zoom(pc, z), /is off/);
  control.setEnabled(true);
  assert.match(control.zoom(tab, z), /Allow it/);
  assert.match(control.zoom(pc, { ...z, display: 'pfd' }), /does not take touches/);
  for (const bad of [{ steps: 0 }, { steps: 0.5 }, { steps: 11 }, { steps: '1' }, { x: 2 }, { y: NaN }, { display: 1 }]) assert.equal(control.zoom(pc, { ...z, ...bad }), 'not a zoom');
  control.pointer(other, { display: 'efb', kind: 'down', x: 0, y: 0 });
  assert.equal(control.zoom(pc, z), 'too many presses');
  control.pointer(other, { display: 'efb', kind: 'up', x: 0, y: 0 });
  assert.equal(control.zoom(pc, { ...z, steps: -3 }), null);
  assert.deepEqual(sent, [-3]);
  for (let i = 0; i < 200; i++) control.zoom(pc, z);
  assert.ok(sent.length <= 90, `${sent.length}`);
});

test('a touch: one finger per display at a time, and it comes off when its device goes', (t) => {
  const sent = [];
  const hook = { touchable: (id) => id === 'gtc' || id === 'gtc2', sendPointer: (d, p) => sent.push(`${d} ${p.kind}`) };
  const control = new Control({ dataDir: null, hook });
  control.setEnabled(true);
  const a = { local: true }, b = { local: true };
  const at = (kind, display = 'gtc') => ({ display, kind, x: 0.5, y: 0.5 });
  control.pointer(a, at('move')); // no finger down: nothing
  control.pointer(a, at('up'));
  control.pointer(a, at('down'));
  control.pointer(b, at('down')); // held by a
  control.pointer(b, at('up'));
  control.pointer(b, at('down', 'gtc2'));
  assert.deepEqual(sent, ['gtc down', 'gtc2 down']);
  control.pointer(a, at('up'));
  control.left(b);
  control.left(b);
  assert.deepEqual(sent.slice(2), ['gtc up', 'gtc2 cancel']);
});

test('a touch: permission withdrawn while the finger is down ends it at once, without a click', () => {
  const sent = [], ID = 'device-one';
  const hook = { touchable: () => true, sendPointer: (d, p) => sent.push(p.kind) };
  const at = (kind) => ({ display: 'gtc', kind, x: 0.5, y: 0.5 });
  const withdraw = {
    off: (c) => c.setEnabled(false),
    device: (c) => c.setAllowed(ID, 'Tablet', false),
    all: (c) => c.setAllowAll(false),
  };
  for (const [name, end] of Object.entries(withdraw)) {
    sent.length = 0;
    const control = new Control({ dataDir: null, hook });
    control.setEnabled(true);
    control.setAllowAll(true);
    const tablet = { local: false, kind: 'app', deviceId: ID };
    control.pointer(tablet, at('down'));
    end(control);
    control.pointer(tablet, at('up'));
    assert.deepEqual(sent, ['down', 'cancel'], name);
    assert.equal(control.holders().size, 0);
  }
});

test('a touch: the same device on a new connection takes over, another device does not', () => {
  const sent = [];
  const control = new Control({ dataDir: null, hook: { touchable: () => true, sendPointer: (d, p) => sent.push(p.kind) } });
  control.setEnabled(true);
  control.setAllowAll(true);
  const conn = (deviceId) => ({ local: false, kind: 'app', deviceId, key: `web|${deviceId}` });
  const at = (kind) => ({ display: 'gtc', kind, x: 0.5, y: 0.5 });
  const before = conn('device-one');
  control.pointer(before, at('down'));
  control.pointer(conn('device-two'), at('down'));
  assert.deepEqual(sent, ['down']);
  const after = conn('device-one');
  assert.equal(control.pointer(after, at('down')), null);
  control.left(before); // the old connection closes at last: nothing of the new one ends
  control.pointer(after, at('up'));
  assert.deepEqual(sent, ['down', 'cancel', 'down', 'up']);
  sent.length = 0; // two tabs of one browser: two fingers, the second one waits
  control.pointer({ ...conn('device-one'), tab: 'a' }, at('down'));
  control.pointer({ ...conn('device-one'), tab: 'b' }, at('down'));
  assert.deepEqual(sent, ['down']);
  control.pointer({ ...conn('device-one'), tab: 'a' }, at('down')); // the first tab on a new connection
  assert.deepEqual(sent, ['down', 'cancel', 'down']);
});
