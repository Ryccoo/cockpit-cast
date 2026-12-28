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
  const seen = {}, one = canvas();
  return states.map(({ w = 80, h = 40, item = g, on: c = one, ...state }) => {
    const before = c.calls, did = redraw(c, w, h, item, state, seen);
    assert.equal(c.calls > before, did, `${g.type}: says what it did`);
    return did;
  });
}

test('a plate, a text, a key and a knob are drawn once, not on every picture', () => {
  for (const g of [{ type: 'panel', options: {} }, { type: 'panel', options: { color: '#5d7382' } }, { type: 'label', options: { text: 'NAV' } }, { type: 'label', options: { text: 'NAV\nCOM', color: '#ffd27f' } }, { type: 'button', options: { text: 'ENT' } }, { type: 'knob', options: { inner: 'x' } }]) {
    assert.deepEqual(drawn(g, {}, {}, {}), [true, false, false], g.type);
    assert.deepEqual(drawn(g, {}, { w: 90 }, { w: 90, h: 50 }, { w: 90, h: 50, dpr: 2 }, { w: 90, h: 50, dpr: 2 }), [true, true, true, true, false], `${g.type}: another size`);
    assert.deepEqual(drawn(g, {}, { item: { ...g, options: { ...g.options } } }), [true, true], `${g.type}: other settings`);
    const other = canvas();
    assert.deepEqual(drawn(g, {}, { on: other }, { on: other }), [true, true, false], `${g.type}: another canvas, which is empty`);
  }
});

/// What a text or a plate is drawn with: the texts (with place, size and colour) and the colours of the gradient. A letter is half as wide as it is high.
function look(g, w, h, state = {}) {
  const out = { texts: [], stops: [] }, c = {
    measureText: (s) => ({ width: s.length * parseFloat(/([\d.]+)px/.exec(c.font)[1]) / 2 }),
    fillText: (s, x, y) => out.texts.push([s, x, Math.round(y * 100) / 100, parseFloat(/([\d.]+)px/.exec(c.font)[1]), c.fillStyle]),
    createLinearGradient: () => ({ addColorStop: (at, color) => out.stops.push(color) }),
  };
  redraw(new Proxy(c, { get: (t, k) => t[k] ?? (() => {}), set: (t, k, v) => ((t[k] = v), true) }), w, h, g, state, {});
  return out;
}
test('a text: one line as it always was; several lines around the middle, and one that is too wide makes all smaller', () => {
  const text = (options, w = 200) => look({ type: 'label', options: { size: 20, ...options } }, w, 100).texts;
  assert.deepEqual(text({ text: 'NAV' }), [['NAV', 100, 50, 20, '#f4f4f2']]);
  assert.deepEqual(text({ text: 'A\nBB', color: '#ffd27f' }), [['A', 100, 38, 20, '#ffd27f'], ['BB', 100, 62, 20, '#ffd27f']]);
  assert.deepEqual(text({ text: 'A\nBBBB' }, 20).map((l) => l[3]), [10, 10]);
  assert.deepEqual(text({ text: 'A', color: 'url(x)' })[0][4], '#f4f4f2', 'only a colour counts');
});
test('a plate: the usual colours without a colour of its own, else its own, lighter at the top', () => {
  const stops = (options) => look({ type: 'panel', options }, 100, 100).stops;
  assert.deepEqual(stops({ style: 'bezel' }), ['#3a3c40', '#2a2c2f']);
  assert.deepEqual(stops({ style: 'frame' }), ['#323438', '#26282b']);
  assert.deepEqual(stops({ style: 'bezel', color: '#303237' }), ['#3a3c42', '#2a2c30']);
  assert.deepEqual(stops({ style: 'bezel', color: '#ffffff' }), ['#ffffff', '#dfdfdf']);
  assert.deepEqual(stops({ style: 'bezel', color: 'red' }), ['#3a3c40', '#2a2c2f']);
});

test('a key: again when it is pressed, let go, or may not be pressed any more', () => {
  assert.deepEqual(drawn({ type: 'button', options: {} }, {}, { pressed: true }, { pressed: true }, {}, { dim: true }, { dim: true }, {}), [true, true, false, true, true, false, true]);
});

test('a knob: again for everything that shows on it, also when the same object changes', () => {
  const g = { type: 'knob', options: { inner: 'x' } }, knob = { ring: 'outer', outer: 0, inner: 0, pushed: false }, seen = {}, c = canvas();
  const again = () => redraw(c, 80, 80, g, { knob }, seen);
  assert.deepEqual([again(), again()], [true, false]);
  for (const [k, v] of [['outer', 0.26], ['inner', 0.26], ['ring', 'inner'], ['pushed', true], ['pushed', false], ['selected', true], ['selected', false]]) {
    knob[k] = v;
    assert.deepEqual([again(), again()], [true, false], `${k} ${v}`);
  }
});

test('a steam gauge: again when a value it shows changes, or the data stops, and not for one it does not show', () => {
  const values = { ias: 90, alt: 3000, hdg: 90 }, V = { live: true, get: (k, fb = 0) => values[k] ?? fb, knows: (k) => k in values };
  for (const [type, key] of [['asi', 'ias'], ['altimeter', 'alt'], ['heading', 'hdg']]) {
    const g = { type, options: {} }, seen = {}, c = canvas(), again = () => { const before = c.calls, did = redraw(c, 200, 200, g, { V }, seen); assert.equal(c.calls > before, did); return did; };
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
  const V = { live: true, v: 100, get: (k, fb = 0) => (k === 'ias' ? V.v : fb), knows: () => false }, seen = {}, c = canvas(), g = { type: 'asi', options: {} };
  let times = 0;
  for (let i = 0; i < 1000; i++) { V.v += 0.0001; if (redraw(c, 200, 200, g, { V }, seen)) times++; }
  assert.ok(times > 50 && times < 200, `${times} times for a tenth of a knot in 1000 steps`);
});

test('a clock is drawn once a second, also late in the day; an altimeter high up follows every foot', () => {
  const late = { live: true, v: 86000, get: () => late.v, knows: () => true }, hand = {}, c = canvas();
  let times = 0;
  for (let i = 0; i < 600; i++) { if (redraw(c, 200, 200, { type: 'clock', options: 0 }, { V: late }, hand)) times++; late.v += 1 / 60; }
  assert.ok(times === 10 || times === 11, `${times} times in 10 seconds`);
  const high = { live: true, v: 41000, get: () => high.v, knows: () => true }, needle = {};
  redraw(c, 200, 200, { type: 'altimeter', options: 0 }, { V: high }, needle);
  for (let i = 0; i < 5; i++) { high.v += 1; assert.equal(redraw(c, 200, 200, { type: 'altimeter', options: 0 }, { V: high }, needle), true); }
});

test('options edited in place (the editor): key says that they changed', () => {
  const g = { type: 'label', options: { text: 'NAV' } }, seen = {}, c = canvas(), again = () => redraw(c, 80, 40, g, { key: JSON.stringify(g.options) }, seen);
  assert.deepEqual([again(), again()], [true, false]);
  g.options.text = 'COM';
  assert.deepEqual([again(), again()], [true, false]);
  g.type = 'panel';
  assert.equal(again(), true);
});
