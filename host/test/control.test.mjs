// Pressing cockpit controls (src/control.mjs): off by default, per-device permission, names only, rate
// limit, remembered on disk. A fake hook records what would go to the cockpit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Control, RATE } from '../src/control.mjs';
import { NOT_READY } from '../src/simValues.mjs';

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

test('at most 60 presses a second per connection', (t) => {
  const { control, sent } = setup(t);
  control.setEnabled(true);
  const c = local();
  const results = Array.from({ length: RATE + 10 }, () => control.press(c, 'AS1000_PFD_FMS_Upper_INC'));
  assert.equal(sent.length, RATE);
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

// ---- switches of the aircraft (B:, L:), and controls held down ----
function withCockpit(t, { pages = 1 } = {}) {
  const s = setup(t, { pages });
  const put = (e) => (s.sent.push(`${e.kind} ${e.name} ${e.op} ${e.value ?? ''}`.trim()), e.name === 'NOPE' ? 'This aircraft has no control "NOPE".' : null);
  const cockpit = Object.assign(new EventEmitter(), { setInput: put, setLocal: put, keyEvent: (name, values) => (s.sent.push(`SK ${name} ${values.join(',')}`.trim()), null) });
  s.cockpit = cockpit;
  s.control = new Control({ dataDir: s.dir, hook: s.hook, cockpit });
  s.control.setEnabled(true);
  return s;
}

test("an aircraft's own switches and variables: set, moved by a step, switched over; nothing else gets through", (t) => {
  const { control, sent } = withCockpit(t);
  for (const e of ['B:DEICE_1:1', 'B:FLAPS:-=12.5', 'L:My Mode:+=1', 'L:X:!', 'L:A:1:2']) assert.equal(control.press(local(), e), null, e);
  assert.deepEqual(sent, ['B DEICE_1 set 1', 'B FLAPS add -12.5', 'L My Mode add 1', 'L X toggle', 'L A:1 set 2']);
  assert.match(control.press(local(), 'B:NOPE:1'), /no control/);
  sent.length = 0;
  const c = local();
  for (const bad of ['B:X', 'B:X:', 'B::1', 'B:X:1e5', 'L:X:(>K:Y)', 'L:X:1;2', 'B:X:abc', 'K:X:1:2:3:4:5:6', 'K:x', 'K:X:1.5']) assert.equal(control.press(c, bad), 'not a cockpit event name', bad);
  assert.deepEqual(sent, []);
});

test('a key event without a cockpit page, or with more than one number, goes over SimConnect', (t) => {
  const a = withCockpit(t, { pages: 0 });
  assert.equal(a.control.press(local(), 'K:GEAR_UP'), null);
  assert.deepEqual(a.sent, ['K GEAR_UP 0', 'SK GEAR_UP']);
  const b = withCockpit(t);
  b.control.press(local(), 'K:GEAR_UP');
  b.control.press(local(), 'K:AXIS_X:-5:2');
  assert.deepEqual(b.sent, ['K GEAR_UP 0', 'SK AXIS_X -5,2']);
});

test('a control held down is let go when it is released, once', (t) => {
  const { control, sent } = withCockpit(t), c = local();
  assert.equal(control.hold(c, { id: 'a', down: ['B:START:1'], up: ['B:START:0'] }), null);
  assert.deepEqual([...control.holders()], [c]);
  control.release(c, { id: 'other' });
  control.release(local(), { id: 'a' }); // another screen
  control.release(c, { id: 'a' });
  control.release(c, { id: 'a' });
  assert.deepEqual(sent, ['B START set 1', 'B START set 0']);
  assert.equal(control.holders().size, 0);
});

test('a control held down is let go when its screen is gone, or loses its permission, or presses it again', (t) => {
  const { control, sent } = withCockpit(t), tab = remote();
  control.setAllowed(tab.deviceId, 'Tablet', true);
  const hold = (id) => control.hold(tab, { id, down: [`B:${id}:1`], up: [`B:${id}:0`] });
  hold('A');
  hold('A');
  assert.deepEqual(sent.splice(0), ['B A set 1', 'B A set 0', 'B A set 1']);
  hold('C');
  control.left(tab);
  assert.deepEqual(sent.splice(0), ['B C set 1', 'B A set 0', 'B C set 0']);
  hold('A');
  control.setAllowed(tab.deviceId, 'Tablet', false);
  assert.deepEqual(sent.splice(0), ['B A set 1', 'B A set 0']);
  assert.match(hold('A'), /Allow it/);
  control.setAllowed(tab.deviceId, 'Tablet', true);
  hold('A');
  control.setEnabled(false);
  assert.deepEqual(sent.splice(0), ['B A set 1', 'B A set 0']);
  assert.match(hold('A'), /Devices/);
  assert.deepEqual(sent, []);
});

test('one touch with several events counts as one press, and does all or nothing', (t) => {
  const { control, sent } = withCockpit(t), c = local(), four = [1, 2, 3, 4].map((n) => `B:THROTTLE_${n}:50`);
  for (let i = 0; i < RATE; i++) assert.equal(control.press(c, four), null);
  assert.equal(sent.length, 4 * RATE);
  assert.equal(control.press(c, four), 'too many presses');
  sent.length = 0;
  for (const bad of [[], ['B:A:1', 'bad name'], Array(9).fill('B:A:1'), [null], undefined, { 0: 'B:A:1' }]) assert.equal(control.press(local(), bad), 'not a cockpit event name', JSON.stringify(bad));
  assert.deepEqual(sent, []);
  assert.match(control.press(local(), ['B:NOPE:1', 'B:A:1']), /no control "NOPE"/, 'what went wrong is told');
  assert.deepEqual(sent.at(-1), 'B A set 1', 'and the others are done');
});

test('a hold with anything wrong in it presses nothing', (t) => {
  const { control, sent } = withCockpit(t), c = local();
  for (const m of [{}, { id: 1, down: [], up: [] }, { id: 'a', down: ['bad name'], up: [] }, { id: 'a', down: ['X'], up: ['(>K:Y)'] }, { id: 'a', down: ['X'], up: null }, { id: 'a', down: Array(9).fill('X'), up: [] }]) {
    assert.equal(control.hold(c, m), 'not a cockpit event name', JSON.stringify(m));
  }
  for (let i = 0; i < 12; i++) control.hold(c, { id: `h${i}`, down: ['X'], up: ['Y'] });
  assert.equal(sent.filter((s) => s === 'X').length, 10, 'at most 10 at a time');
});

test('a control held down: the same screen on a new connection keeps it down; what it does not hold any more is let go', (t) => {
  const { control, sent } = withCockpit(t);
  control.setAllowAll(true);
  const first = { ...remote(), key: 'k', tab: 't' }, again = { ...first }, other = { ...first, tab: 'other' };
  const hold = (c, id, by = 0) => control.hold(c, { id, down: [`B:${id}:1`], up: [`B:${id}:${by}`] });
  hold(first, 'STARTER');
  hold(first, 'TEST');
  assert.equal(hold(other, 'STARTER'), null, 'another tab is another person');
  control.release(other, { id: 'STARTER' });
  sent.length = 0;
  assert.equal(hold(again, 'STARTER'), null);
  assert.deepEqual(sent.splice(0), ['B TEST set 0'], 'the starter was not interrupted');
  control.left(first); // the old connection is noticed to be dead at last
  assert.deepEqual(sent, [], 'and takes nothing from the finger that is there now');
  control.release(again, { id: 'STARTER' });
  assert.deepEqual(sent.splice(0), ['B STARTER set 0']);
  hold(first, 'STARTER');
  sent.length = 0;
  hold(again, 'STARTER', 2); // the layout changed: another way to let go
  assert.deepEqual(sent, ['B STARTER set 0', 'B STARTER set 1']);
});

test('letting go that cannot reach the sim (a flight is starting) is done when the controls are known again', (t) => {
  const { control, sent, cockpit } = withCockpit(t), c = local();
  control.hold(c, { id: 'a', down: ['B:START:1'], up: ['B:START:0'] });
  const set = cockpit.setInput;
  cockpit.setInput = () => NOT_READY;
  control.left(c);
  assert.deepEqual(sent.splice(0), ['B START set 1']);
  cockpit.setInput = set;
  cockpit.emit('ready');
  cockpit.emit('ready');
  assert.deepEqual(sent, ['B START set 0'], 'once');
});

test('letting go waits until the control is listed, and is never done in another aircraft', (t) => {
  const { control, sent, cockpit } = withCockpit(t), c = local(), set = cockpit.setInput;
  const down = (up, id = 'a') => control.hold(c, { id, down: ['B:START:1'], up: [up] });
  cockpit.aircraft = 'c172';
  down('B:START:0');
  cockpit.setInput = () => NOT_READY;
  control.release(c, { id: 'a' });
  cockpit.emit('ready'); // the first list: START is not in it yet
  cockpit.setInput = set;
  sent.length = 0;
  cockpit.emit('ready');
  assert.deepEqual(sent.splice(0), ['B START set 0']);
  // Still held, or let go but not sent yet, as another aircraft is loaded: nobody pressed that switch there.
  down('B:START:!');
  down('L:START:!', 'b');
  control.hold(c, { id: 'k', down: ['K:SET_STARTER1_HELD:1'], up: ['K:SET_STARTER1_HELD:0', 'K:TWO:1:2'] });
  cockpit.setInput = () => NOT_READY;
  control.release(c, { id: 'a' });
  cockpit.aircraft = 'tbm';
  cockpit.setInput = set;
  sent.length = 0;
  cockpit.emit('ready');
  control.release(c, { id: 'b' });
  assert.deepEqual(sent, []);
  control.release(c, { id: 'k' });
  assert.ok(sent.length, 'a key event of the sim ends in any aircraft');
  // Pressed as the sim had not told yet which aircraft it is.
  cockpit.aircraft = null;
  down('L:START:0');
  cockpit.aircraft = 'tbm';
  sent.length = 0;
  control.release(c, { id: 'a' });
  assert.deepEqual(sent, ['L START set 0']);
});

test('a press that did not go down needs no letting go', (t) => {
  const { control, sent, cockpit } = withCockpit(t), c = local(), set = cockpit.setInput;
  cockpit.setInput = () => NOT_READY;
  assert.equal(control.hold(c, { id: 'a', down: ['B:PITOT:!'], up: ['B:PITOT:!'] }), NOT_READY);
  assert.equal(control.holders().size, 0);
  cockpit.setInput = set;
  control.release(c, { id: 'a' });
  cockpit.emit('ready');
  assert.deepEqual(sent, []);
  // One of two went down: that one must come back.
  assert.match(control.hold(c, { id: 'a', down: ['B:NOPE:1', 'B:START:1'], up: ['B:START:0'] }), /no control/);
  sent.length = 0;
  control.release(c, { id: 'a' });
  assert.deepEqual(sent, ['B START set 0']);
});

test('CockpitCast closes: whatever is held is let go', (t) => {
  const { control, sent } = withCockpit(t);
  control.hold(local(), { id: 'a', down: ['B:START:1'], up: ['B:START:0'] });
  control.close();
  assert.deepEqual(sent, ['B START set 1', 'B START set 0']);
  assert.equal(control.holders().size, 0);
});
