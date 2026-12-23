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
