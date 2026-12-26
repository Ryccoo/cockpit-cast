// What a layout is made of in the browser (public/gauges.js): drawn again only when something about it changed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const window = {};
new Function('window', fs.readFileSync(new URL('../public/gauges.js', import.meta.url), 'utf8'))(window);
const { redraw } = window.CockpitGauges;

/// A canvas context that only counts what is done with it.
function canvas() {
  const c = { calls: 0 };
  return new Proxy(c, {
    get: (t, k) => (k === 'calls' ? t.calls : k === 'measureText' ? () => ({ width: 10, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop() {} }) : k in t ? t[k] : () => { t.calls++; }),
    set: (t, k, v) => ((t[k] = v), true),
  });
}
/// Draws the item in each of these states, one after the other, and says which of them were really drawn.
function drawn(g, ...states) {
  const seen = {};
  return states.map(({ w = 80, h = 40, item = g, ...state }) => {
    const c = canvas(), did = redraw(c, w, h, item, state, seen);
    assert.equal(c.calls > 0, did, `${g.type}: says what it did`);
    return did;
  });
}

test('a plate, a text, a key and a knob are drawn once, not on every picture', () => {
  for (const g of [{ type: 'panel', options: {} }, { type: 'label', options: { text: 'NAV' } }, { type: 'button', options: { text: 'ENT' } }, { type: 'knob', options: { inner: 'x' } }]) {
    assert.deepEqual(drawn(g, {}, {}, {}), [true, false, false], g.type);
    assert.deepEqual(drawn(g, {}, { w: 90 }, { w: 90, h: 50 }, { w: 90, h: 50, dpr: 2 }, { w: 90, h: 50, dpr: 2 }), [true, true, true, true, false], `${g.type}: another size`);
    assert.deepEqual(drawn(g, {}, { item: { ...g, options: { ...g.options } } }), [true, true], `${g.type}: other settings`);
  }
});

test('a key: again when it is pressed, let go, or may not be pressed any more', () => {
  assert.deepEqual(drawn({ type: 'button', options: {} }, {}, { pressed: true }, { pressed: true }, {}, { dim: true }, { dim: true }, {}), [true, true, false, true, true, false, true]);
});

test('a knob: again for everything that shows on it, also when the same object changes', () => {
  const g = { type: 'knob', options: { inner: 'x' } }, knob = { ring: 'outer', outer: 0, inner: 0, pushed: false }, seen = {};
  const again = () => redraw(canvas(), 80, 80, g, { knob }, seen);
  assert.deepEqual([again(), again()], [true, false]);
  for (const [k, v] of [['outer', 0.26], ['inner', 0.26], ['ring', 'inner'], ['pushed', true], ['pushed', false], ['selected', true], ['selected', false]]) {
    knob[k] = v;
    assert.deepEqual([again(), again()], [true, false], `${k} ${v}`);
  }
});

test('a steam gauge: again when a value it shows changes, or the data stops, and not for one it does not show', () => {
  const values = { ias: 90, alt: 3000, hdg: 90 }, V = { live: true, get: (k, fb = 0) => values[k] ?? fb, knows: (k) => k in values };
  for (const [type, key] of [['asi', 'ias'], ['altimeter', 'alt'], ['heading', 'hdg']]) {
    const g = { type, options: {} }, seen = {}, again = () => { const c = canvas(), did = redraw(c, 200, 200, g, { V }, seen); assert.equal(c.calls > 0, did); return did; };
    assert.deepEqual([again(), again(), again()], [true, false, false], type);
    values[key] += 5;
    assert.deepEqual([again(), again()], [true, false], `${type}: its value`);
    values.somethingElse = Math.random();
    assert.equal(again(), false, `${type}: another value`);
    values[key] += 1e-7; // values of the sim are never quite still
    assert.equal(again(), false, `${type}: far less than a needle shows`);
    V.live = false;
    assert.deepEqual([again(), again()], [true, false], `${type}: no data`);
    V.live = true;
    assert.deepEqual([again(), again()], [true, false], `${type}: data again`);
  }
});

test('a gauge that creeps is drawn as soon as the change can be seen', () => {
  const V = { live: true, v: 100, get: (k, fb = 0) => (k === 'ias' ? V.v : fb), knows: () => false }, seen = {}, g = { type: 'asi', options: {} };
  let times = 0;
  for (let i = 0; i < 1000; i++) { V.v += 0.0001; if (redraw(canvas(), 200, 200, g, { V }, seen)) times++; }
  assert.ok(times > 50 && times < 200, `${times} times for a tenth of a knot in 1000 steps`);
});

test('a clock is drawn once a second, also late in the day; an altimeter high up follows every foot', () => {
  const late = { live: true, v: 86000, get: () => late.v, knows: () => true }, hand = {};
  let times = 0;
  for (let i = 0; i < 600; i++) { if (redraw(canvas(), 200, 200, { type: 'clock', options: 0 }, { V: late }, hand)) times++; late.v += 1 / 60; }
  assert.ok(times === 10 || times === 11, `${times} times in 10 seconds`);
  const high = { live: true, v: 41000, get: () => high.v, knows: () => true }, needle = {};
  redraw(canvas(), 200, 200, { type: 'altimeter', options: 0 }, { V: high }, needle);
  for (let i = 0; i < 5; i++) { high.v += 1; assert.equal(redraw(canvas(), 200, 200, { type: 'altimeter', options: 0 }, { V: high }, needle), true); }
});

test('options edited in place (the editor): key says that they changed', () => {
  const g = { type: 'label', options: { text: 'NAV' } }, seen = {}, again = () => redraw(canvas(), 80, 40, g, { key: JSON.stringify(g.options) }, seen);
  assert.deepEqual([again(), again()], [true, false]);
  g.options.text = 'COM';
  assert.deepEqual([again(), again()], [true, false]);
  g.type = 'panel';
  assert.equal(again(), true);
});
