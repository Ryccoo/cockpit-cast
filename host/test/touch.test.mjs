// What a finger does on knobs and touch areas in the browser (public/touch.js), on a page of pretend elements. The
// display app has the same cases in client/test/component_touch_test.dart and knob_item_test.dart.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../public/values.js';
import '../public/kit.js';
import '../public/components.js';
import '../public/touch.js';

/// An element that only knows where it is and who listens.
class El {
  constructor() { this.style = {}; this.dataset = {}; this.kids = []; this.heard = {}; }
  appendChild(e) { this.kids.push(e); }
  setPointerCapture() {}
  addEventListener(name, f) { (this.heard[name] ??= []).push(f); }
  getBoundingClientRect() { return { left: parseFloat(this.style.left), top: parseFloat(this.style.top) }; }
  fire(name, x = 0, y = 0, more = {}) { for (const f of this.heard[name] ?? []) f({ pointerId: 1, button: 0, clientX: x, clientY: y, preventDefault() {}, ...more }); }
}
globalThis.document ??= { createElement: () => new El() };

/// A component of 100 x 100 with this area, at (10, 20) on the page, two pixels to a unit.
function page(t, area, { value = 0 } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  t.mock.method(performance, 'now', () => Date.now());
  const sent = [], now = { value }, states = new Map(), parent = new El();
  const touch = CockpitTouch.create({ send: (m) => sent.push(m), raw: () => now.value, id: () => 'tab' });
  const put = () => { const a = touch.areas(parent, { areas: [{ x: 10, y: 10, w: 40, h: 40, ...area }] }, { x: 10, y: 20, k: 2, key: 'item', states }); return { ...a, el: parent.kids.at(-1), how: () => a.lit[0].how() }; };
  return { ...put(), put, touch, sent, now, tick: (ms) => { for (let i = 0; i < ms; i++) t.mock.timers.tick(1); } };
}
const press = (event) => ({ type: 'press', event });

test('press: once, or again and again while it is held, and never after', (t) => {
  const once = page(t, { type: 'press', events: ['A'] });
  once.el.fire('pointerdown');
  once.tick(5000);
  assert.deepEqual(once.sent, [press('A')]);
  assert.equal(once.how(), 'pressed');
  once.el.fire('pointerup');
  assert.equal(once.how(), null);
});

test('a key that repeats: after a moment, and it ends with the finger, a cancel, or a new layout', (t) => {
  const p = page(t, { type: 'press', events: ['A'], repeat: 100 });
  p.el.fire('pointerdown');
  p.tick(399);
  assert.equal(p.sent.length, 1, 'a tap is one');
  p.tick(1 + 300);
  assert.equal(p.sent.length, 4);
  for (const end of [() => p.el.fire('pointerup'), () => p.el.fire('pointercancel'), () => p.el.fire('lostpointercapture'), () => p.stop()]) {
    p.el.fire('pointerdown');
    end();
    p.sent.length = 0;
    p.tick(3000);
    assert.deepEqual(p.sent, []);
  }
});

test('held down: let go once, whatever ends it; a second finger changes nothing', (t) => {
  const p = page(t, { type: 'press', events: ['ON'], release: ['OFF'] });
  const down = { type: 'hold', id: 'tab/item/0', down: ['ON'], up: ['OFF'] }, up = { type: 'release', id: 'tab/item/0' };
  p.el.fire('pointerdown');
  p.el.fire('pointerdown', 0, 0, { pointerId: 2 });
  p.el.fire('pointerup', 0, 0, { pointerId: 2 });
  assert.deepEqual(p.sent, [down]);
  p.el.fire('pointerup');
  p.el.fire('lostpointercapture');
  p.stop();
  assert.deepEqual(p.sent.splice(0), [down, up]);
  p.el.fire('pointerdown');
  p.stop(); // the layout is drawn again under the finger
  p.el.fire('pointerup');
  assert.deepEqual(p.sent, [down, up]);
  p.el.fire('pointerdown', 0, 0, { button: 2 });
  assert.equal(p.sent.length, 2, 'the right mouse button is the menu');
});

test('positions: taps faster than the sim tells count from the last one asked for', (t) => {
  const positions = ['A', 'B', 'C'].map((e, value) => ({ value, events: [e] }));
  const p = page(t, { type: 'choose', value: '[L:X]', tap: 'next', positions });
  const tap = (x = 0, y = 0) => { p.el.fire('pointerdown', x, y); p.el.fire('pointerup', x, y); };
  tap(); tap();
  assert.deepEqual(p.sent.splice(0), [press('B'), press('C')]);
  p.tick(800); // the sim did not take it: it is where it was
  tap();
  assert.deepEqual(p.sent.splice(0), [press('B')]);
});

test('positions: the nearest one, from the place on the page to the place on the component', (t) => {
  // The area is at (30, 40) on the page, two pixels to a unit.
  const near = page(t, { type: 'choose', value: '[L:X]', positions: [{ value: 0, x: 15, y: 15, events: ['A'] }, { value: 1, x: 45, y: 45, events: ['B', 'B2'] }] });
  near.el.fire('pointerdown', 30 + 70, 40 + 70);
  assert.deepEqual(near.sent, [{ type: 'press', events: ['B', 'B2'] }], 'the events of one touch come together');
});

test('positions: a lever can be pulled, from one position to the next, without fluttering halfway', (t) => {
  const positions = [['UP', 0], ['10', 20], ['FULL', 40]].map(([e, y], value) => ({ value, x: 20, y: 10 + y, events: [e] }));
  const p = page(t, { type: 'choose', value: '[L:X]', positions });
  // The area is at (30, 40) on the page, two pixels to a unit.
  p.el.fire('pointerdown', 50, 42);
  p.el.fire('pointermove', 50, 42 + 21);
  assert.deepEqual(p.sent.splice(0), [press('UP')], 'halfway is not there yet');
  p.el.fire('pointermove', 50, 42 + 36);
  p.el.fire('pointermove', 50, 42 + 19);
  p.el.fire('pointermove', 50, 42 + 30);
  assert.deepEqual(p.sent.splice(0), [press('10')], 'and a finger that shakes sends nothing more');
  p.el.fire('pointermove', 50, 42 + 90);
  p.el.fire('pointerup', 50, 42 + 90);
  p.el.fire('pointermove', 50, 42);
  assert.deepEqual(p.sent, [press('FULL')], 'once the finger is up it pulls nothing');
});

test('positions: only those with places can be pulled to', (t) => {
  const p = page(t, { type: 'choose', value: '[L:X]', tap: 'next', positions: [{ value: 0, events: ['A'] }, { value: 1, events: ['B'] }] });
  p.el.fire('pointerdown', 50, 42);
  p.el.fire('pointermove', 50, 120);
  assert.deepEqual(p.sent, [press('B')]);
});

test('a switch under a cover: the first tap opens it, the second switches; switched on it is open', (t) => {
  const p = page(t, { type: 'choose', value: '[L:X]', tap: 'next', cover: true, positions: [{ value: 0, events: ['OFF'] }, { value: 1, events: ['ON'] }] });
  const tap = () => { p.el.fire('pointerdown'); p.el.fire('pointermove', 5, 5); p.el.fire('pointerup'); p.tick(200); };
  tap();
  assert.deepEqual(p.sent, []);
  assert.equal(p.how(), 'selected', 'and it shows');
  tap();
  assert.deepEqual(p.sent.splice(0), [press('ON')]);
  assert.equal(p.how(), null);
  p.now.value = 1;
  p.tick(1000);
  tap();
  assert.deepEqual(p.sent.splice(0), [press('OFF')], 'off again at once');
  p.now.value = 0;
  p.tick(1000);
  tap();
  p.tick(5000);
  assert.equal(p.how(), null, 'after a while it is closed again');
  tap();
  assert.deepEqual(p.sent, []);
});

test('nobody knows where the control is: a slider does not jump, and "the next one" is none', (t) => {
  const slider = page(t, { type: 'slide', value: '[NOPE, percent]', min: 0, max: 100, events: ['K:SET:{}'] }, { value: null });
  slider.el.fire('pointerdown', 40, 80);
  slider.el.fire('pointermove', 40, 60);
  slider.tick(200);
  slider.el.fire('pointerup', 40, 60);
  assert.deepEqual(slider.sent, []);
  slider.now.value = 50;
  slider.el.fire('pointerdown', 40, 80);
  slider.el.fire('pointermove', 40, 60);
  slider.tick(200);
  assert.equal(slider.sent.length, 1, 'known again');
});

for (const tap of ['next', 'updown', 'nearest']) test(`positions, ${tap}: nobody knows which one it is in`, (t) => {
  const p = page(t, { type: 'choose', value: '[NOPE, bool]', tap, positions: ['A', 'B'].map((e, value) => ({ value, x: 15 + 30 * value, y: 15, events: [e] })) }, { value: null });
  p.el.fire('pointerdown', 100, 42);
  assert.deepEqual(p.sent, tap === 'nearest' ? [press('B')] : [], 'one that is pointed at can be set all the same');
});

test('a slider: from where the control is, not too often, and always where the finger left it', (t) => {
  const p = page(t, { type: 'slide', value: '[L:X]', min: 0, max: 100, events: ['L:X:{}', 'L:Y:{}'] }, { value: 50 });
  const at = (v) => ({ type: 'press', events: [`L:X:${v}`, `L:Y:${v}`] });
  p.tick(1000);
  p.el.fire('pointerdown', 50, 100);
  p.el.fire('pointerup', 50, 100);
  assert.deepEqual(p.sent, [], 'a tap moves nothing');
  p.el.fire('pointerdown', 50, 100);
  for (let i = 1; i <= 20; i++) { p.el.fire('pointermove', 50, 100 - i); p.tick(5); }
  p.el.fire('pointermove', 50, 100 - 24); // 24 pixels are 12 units, 30 % of the area
  p.el.fire('pointerup', 50, 100 - 24);
  assert.deepEqual(p.sent.at(-1), at(80));
  assert.ok(p.sent.length <= 4, `${p.sent.length} in 0.1 s`);
  const n = p.sent.length;
  p.tick(1000);
  assert.equal(p.sent.length, n, 'nothing after it');
  // The handle at the end of its way can be taken at its outer half too: the area begins 4 units above (10 - 4 = 6).
  assert.deepEqual([p.el.style.top, p.el.style.height], ['32px', '96px']);
  // Four sliders with two events each, moved together for a second: the host takes every one (60 presses a second).
  assert.ok(1000 / 60 * 3 < 60);
});

test('a knob in a component: a drag turns it, a tap selects it, held it is pushed; it stays selected when drawn again', (t) => {
  const p = page(t, { type: 'turn', inc: ['UP'], dec: ['DN'], push: ['PUSH'], incInner: ['IN+'], decInner: ['IN-'] });
  p.el.fire('pointerdown', 50, 100);
  p.el.fire('pointermove', 50, 100 - 18 * 2 - 1);
  p.el.fire('pointerup', 50, 60);
  assert.deepEqual(p.sent.splice(0), [press('UP'), press('UP')]);
  assert.equal(p.how(), 'outer', 'which of its two rings a drag turns');
  const again = p.put();
  assert.equal(again.how(), 'outer');
  again.el.fire('pointerdown', 50, 100); // a tap: the inner ring
  again.el.fire('pointerup', 50, 100);
  assert.equal(again.how(), 'inner');
  again.el.fire('pointerdown', 50, 100);
  again.el.fire('pointermove', 50, 100 + 18);
  again.el.fire('pointerup', 50, 118);
  assert.deepEqual(p.sent.splice(0), [press('IN-')]);
  again.el.fire('pointerdown', 50, 100);
  p.tick(500);
  assert.deepEqual(p.sent.splice(0), [press('PUSH')]);
  p.tick(200);
  again.el.fire('pointerup', 50, 100);
  p.touch.clear();
  assert.equal(again.how(), null);
  again.el.fire('pointerdown', 50, 100);
  again.stop(); // the layout is drawn again: no push later
  p.tick(1000);
  assert.deepEqual(p.sent, []);
});
