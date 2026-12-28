// Any sim value and an aircraft's controls (src/simValues.mjs), against a fake SimConnect connection.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { NOT_READY, SimValues } from '../src/simValues.mjs';
import { compile } from '../src/values.mjs';
import { parseEvent } from '../src/control.mjs';

class FakeHandle extends EventEmitter {
  constructor() { super(); this.calls = []; this.send = 0; this.controls = { FLAPS: 11n, PITOT: 22n }; this.positions = { FLAPS: 30, PITOT: 0 }; }
  log(...a) { this.calls.push(a); return ++this.send; }
  addToDataDefinition(id, name, unit) { return this.log('define', id, name, unit); }
  requestDataOnSimObject(req, def, _obj, period, flags) { return this.log(period === 0 ? 'stop' : 'read', req, def, flags); }
  clearDataDefinition(id) { return this.log('clear', id); }
  enumerateInputEvents() {
    this.log('list');
    this.emit('inputEventsList', { inputEventDescriptors: Object.entries(this.controls).map(([name, inputEventIdHash]) => ({ name, inputEventIdHash })) });
  }
  subscribeInputEvent(h) { return this.log('follow', h); }
  unsubscribeInputEvent(h) { return this.log('unfollow', h); }
  getInputEvent(req, h) { this.log('ask', h); const name = Object.keys(this.controls).find((n) => this.controls[n] === h); queueMicrotask(() => this.emit('getInputEvent', { requestID: req, value: this.positions[name] })); return this.send; }
  setInputEvent(h, v) { return this.log('set', h, v); }
  mapClientEventToSimEvent(id, name) { return this.log('map', id, name); }
  transmitClientEventEx(_o, id, _g, _f, ...values) { return this.log('key', id, ...values); }
  setDataOnSimObject(id, _o, { buffer }) { return this.log('write', id, Buffer.from(buffer.getBuffer()).readDoubleLE(0)); }
  did(what) { return this.calls.filter((c) => c[0] === what).map((c) => c.slice(1)); }
}
const refs = (...f) => f.flatMap((x) => compile(x).refs);
const data = (requestID, value) => ({ requestID, data: { readFloat64: () => value } });
const soon = () => new Promise((r) => setImmediate(r));
function setup(t, ...wanted) {
  const v = new SimValues(), h = new FakeHandle();
  t.after(() => v.detach());
  v.setWanted(refs(...wanted));
  v.attach(h);
  v.aircraftChanged();
  return { v, h };
}

test('a sim value is read until nobody wants it; a late answer after that is not mixed up', (t) => {
  const { v, h } = setup(t, '[LIGHT NAV, bool]', '[L:X]');
  const [[a], [b]] = h.did('define');
  assert.deepEqual(h.did('define').map((d) => d.slice(1)), [['LIGHT NAV', 'bool'], ['L:X', 'number']]);
  v.onData(data(a, 1));
  v.onData(data(b, 2.5));
  assert.equal(v.value('[LIGHT NAV, bool]'), 1);
  assert.equal(v.value('[L:X]'), 2.5);
  v.setWanted(refs('[L:X]'));
  assert.deepEqual(h.did('clear'), [[a]]);
  assert.equal(v.onData(data(a, 1)), true, 'claimed, so the gauges do not read it as theirs');
  assert.equal(v.value('[LIGHT NAV, bool]'), undefined);
  assert.equal(v.onData(data(20, 1)), false, "the gauges' own request");
});

test('a control: its position now, each change, and the next aircraft without it', async (t) => {
  const { v, h } = setup(t, '[B:FLAPS]');
  await soon();
  assert.equal(v.value('[B:FLAPS]'), 30);
  h.emit('subscribeInputEvent', { inputEventIdHash: 11n, value: 60 });
  assert.equal(v.value('[B:FLAPS]'), 60);
  h.controls = { OTHER: 33n };
  v.aircraftChanged();
  assert.equal(v.value('[B:FLAPS]'), undefined);
  assert.equal(v.error('[B:FLAPS]'), null, 'it may still come');
  let told = 0;
  v.on('errors', () => told++);
  v.listInputs(true);
  assert.match(v.error('[B:FLAPS]'), /no control "FLAPS"/);
  assert.equal(told, 1);
});

test('a name the sim does not know is told once; other exceptions are not ours', (t) => {
  const { v, h } = setup(t, '[NO SUCH, bool]');
  const send = h.calls.findIndex((c) => c[0] === 'define') + 1;
  let told = 0;
  v.on('errors', () => told++);
  assert.equal(v.onException({ sendId: send }), true);
  assert.equal(v.onException({ sendId: send + 1 }), true, 'the request for it fails too');
  assert.equal(told, 1);
  assert.match(v.error('[NO SUCH, bool]'), /does not know/);
  assert.equal(v.onException({ sendId: 999 }), false);
});

test('setting a control: to a position, by a step, over; a fast knob counts from where it was just put', async (t) => {
  const { v, h } = setup(t, '[B:FLAPS]');
  await soon();
  for (const e of ['B:FLAPS:50', 'B:FLAPS:+=5', 'B:FLAPS:+=5', 'B:FLAPS:-=1.5']) assert.equal(v.setInput(parseEvent(e)), null);
  assert.deepEqual(h.did('set'), [[11n, 50], [11n, 55], [11n, 60], [11n, 58.5]]);
  v.setInput(parseEvent('B:PITOT:!')); // shown nowhere: asked first
  assert.equal(h.did('set').length, 4);
  await soon();
  assert.deepEqual(h.did('set').at(-1), [22n, 1]);
  // Some aircraft add controls a while after loading: only after the last list one is missing.
  assert.equal(v.setInput(parseEvent('B:NOPE:1')), NOT_READY);
  v.listInputs(true);
  assert.match(v.setInput(parseEvent('B:NOPE:1')), /no control "NOPE"/);
});

test("an aircraft's own variable: written at once, or read first when it moves by a step", (t) => {
  const { v, h } = setup(t);
  v.setLocal(parseEvent('L:MODE:3'));
  const [id] = h.did('define').at(-1);
  assert.deepEqual(h.did('write'), [[id, 3]]);
  v.setAt.clear();
  v.setLocal(parseEvent('L:MODE:+=1'));
  assert.equal(h.did('define').length, 1, 'defined once');
  v.onData(data(h.did('read').at(-1)[0], 7));
  assert.deepEqual(h.did('write').at(-1), [id, 8]);
});

test('an answer about the aircraft before, or one that comes too late, decides nothing', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });
  const { v, h } = setup(t), over = parseEvent('L:SW:!'), asked = () => h.did('read').at(-1)[0];
  v.setLocal(over);
  const old = asked();
  v.aircraftChanged('another');
  v.setLocal(over);
  v.onData(data(old, 1));
  assert.deepEqual(h.did('write'), []);
  v.onData(data(asked(), 0));
  assert.deepEqual(h.did('write').map(([, x]) => x), [1]);
  // Pressed a moment ago in this one: that says nothing about the next one.
  v.aircraftChanged('a third');
  v.setLocal(over);
  assert.equal(h.did('write').length, 1, 'asked again');
  const late = asked();
  t.mock.timers.tick(6100);
  v.setLocal(over);
  v.onData(data(late, 1));
  assert.equal(h.did('write').length, 1);
  v.onData(data(asked(), 0));
  assert.deepEqual(h.did('write').map(([, x]) => x), [1, 1]);
});

test('key events: mapped once, a negative number as SimConnect wants it, refused once the sim does not know it', (t) => {
  const { v, h } = setup(t);
  v.keyEvent('AP_VS_VAR_SET_ENGLISH', [-500]);
  v.keyEvent('AP_VS_VAR_SET_ENGLISH', [700, 1]);
  assert.equal(h.did('map').length, 1);
  assert.deepEqual(h.did('key').map((k) => k.slice(1)), [[4294966796], [700, 1]]);
  v.onException({ sendId: h.calls.findIndex((c) => c[0] === 'map') + 1 });
  assert.equal(v.onException({ sendId: h.calls.length }), true, 'sending it fails too');
  assert.match(v.keyEvent('AP_VS_VAR_SET_ENGLISH', [1]), /does not know the key event/);
  assert.equal(h.did('key').length, 2);
});

test('a control that refuses a position: the log says which one, once', (t) => {
  const { v, h } = setup(t), said = t.mock.method(console, 'warn', () => {});
  for (let i = 0; i < 150; i++) v.setInput(parseEvent(`B:FLAPS:${i}`));
  assert.equal(v.onException({ sendId: h.calls.length }), true);
  assert.equal(v.onException({ sendId: h.calls.length - 1 }), true);
  assert.equal(said.mock.calls.filter((c) => /refused.*FLAPS/.test(c.arguments.join(' '))).length, 1);
  assert.ok(v.sets.size <= 100);
});

test('no sim: nothing is set, and the reason says so; the wanted values are read after it connects', (t) => {
  const v = new SimValues(), h = new FakeHandle();
  t.after(() => v.detach());
  for (const why of [v.setInput(parseEvent('B:X:1')), v.setLocal(parseEvent('L:X:1')), v.keyEvent('GEAR_UP')]) assert.match(why, /not ready/);
  v.setWanted(refs('[L:X]'));
  v.setRecording(true);
  v.attach(h);
  assert.equal(h.did('define')[0][1], 'L:X');
  assert.deepEqual(h.did('follow'), [[0n]], 'recording starts with it');
  v.detach();
  assert.equal(v.value('[L:X]'), undefined);
  v.attach(new FakeHandle()); // the sim started again
});

test('recording: only real changes, and the shown controls are followed again after it', async (t) => {
  const { v, h } = setup(t, '[B:FLAPS]');
  const seen = [];
  v.on('recorded', (r) => seen.push([r.kind, r.name, r.was, r.value]));
  v.setRecording(true);
  await soon();
  h.emit('subscribeInputEvent', { inputEventIdHash: 11n, value: 30 }); // told every frame, no change
  h.emit('subscribeInputEvent', { inputEventIdHash: 22n, value: 1 });
  const gear = h.did('define').find((d) => d[1] === 'GEAR HANDLE POSITION')[0];
  v.onData(data(gear, 1));
  v.onData(data(gear, 0));
  assert.deepEqual(seen, [['control', 'PITOT', 0, 1], ['value', 'Gear lever', 1, 0]]);
  h.calls = [];
  v.setRecording(false);
  assert.deepEqual(h.did('unfollow'), [[0n]]);
  assert.deepEqual(h.did('follow'), [[11n]]);
  h.emit('subscribeInputEvent', { inputEventIdHash: 22n, value: 0 });
  assert.equal(seen.length, 2);
});

test('a control whose position is not known yet: what follows waits for the answer too, in its order', async (t) => {
  const { v, h } = setup(t);
  for (const e of ['B:PITOT:!', 'B:PITOT:0']) v.setInput(parseEvent(e)); // pressed and let go before the sim answers
  await soon();
  assert.deepEqual(h.did('set'), [[22n, 1], [22n, 0]], 'let go last');
  v.setAt.clear();
  h.positions.FLAPS = 10;
  for (let i = 0; i < 5; i++) v.setInput(parseEvent('B:FLAPS:+=1'));
  assert.equal(h.did('ask').filter(([x]) => x === 11n).length, 1, 'asked once');
  await soon();
  assert.deepEqual(h.did('set').at(-1), [11n, 15], 'five steps are five steps');
});

test('a control that never says where it stands: a press is dropped, the letting go is not', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });
  const { v, h } = setup(t);
  h.getInputEvent = () => 0; // no answer
  for (const e of ['B:PITOT:!', 'B:PITOT:0']) v.setInput(parseEvent(e));
  v.setInput(parseEvent('B:FLAPS:+=1'));
  t.mock.timers.tick(6100);
  assert.deepEqual(h.did('set'), [[22n, 0]]);
  assert.equal(v.asking.size, 0, 'and the next press works again');
});

test('a flight that starts while a switch is looked for: its first move is still found', async (t) => {
  const { v, h } = setup(t), seen = [];
  v.on('recorded', (r) => seen.push(r.name));
  v.setRecording(true);
  await soon();
  const gear = h.did('define').find((d) => d[1] === 'GEAR HANDLE POSITION')[0];
  v.onData(data(gear, 1));
  v.aircraftChanged();
  v.onData(data(gear, 0));
  assert.deepEqual(seen, ['Gear lever']);
});

test('connected again: no control is called missing before the sim has listed them', (t) => {
  const { v } = setup(t, '[B:NEW]');
  v.listInputs(true);
  assert.match(v.error('[B:NEW]'), /no control/);
  v.detach();
  const h = new FakeHandle();
  h.controls = {};
  v.attach(h);
  v.setWanted(refs('[B:NEW]', '[B:OTHER]'));
  assert.equal(v.error('[B:OTHER]'), null);
  let ready = 0;
  v.on('ready', () => ready++);
  h.controls = { NEW: 5n };
  v.aircraftChanged();
  assert.equal(ready, 1);
});

test('what the aircraft has: told when it changes, kept for another flight in the same one, forgotten in the next', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });
  const v = new SimValues(), h = new FakeHandle(), told = [];
  t.after(() => v.detach());
  v.on('fitted', () => told.push([v.fitted.aircraft, [...v.fitted.controls].sort().join(), v.fitted.all].join(' ')));
  v.setWanted([]);
  v.attach(h);
  v.aircraftChanged('one');
  assert.deepEqual(told, ['one  false', 'one FLAPS,PITOT false']);
  told.length = 0;
  // Some controls are listed only later; after the last list no more will come.
  h.controls.GEAR = 33n;
  t.mock.timers.tick(120_000);
  assert.deepEqual([told[0], told.at(-1)], ['one FLAPS,GEAR,PITOT false', 'one FLAPS,GEAR,PITOT true']);
  assert.equal(told.length, 2, 'the same list again is not told');
  told.length = 0;
  v.aircraftChanged('one');
  t.mock.timers.tick(120_000);
  assert.deepEqual(told, [], 'another flight in the same aircraft: nothing is drawn again');
  h.controls = { OTHER: 5n };
  v.aircraftChanged('two');
  assert.deepEqual(told, ['two  false', 'two OTHER false']);
  told.length = 0;
  v.detach();
  assert.deepEqual(told, ['  false'], 'the sim closed: nothing is known');
});
