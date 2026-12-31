// What a layout is made of in the browser (public/gauges.js): drawn again only when something about it changed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createCanvas } from '@napi-rs/canvas';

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
  const values = { ias: 90, alt: 3000, baro: 29.92, hdg: 90 }, V = { live: true, get: (k, fb = 0) => values[k] ?? fb, knows: (k) => k in values };
  for (const [type, key, options = {}] of [['asi', 'ias'], ['altimeter', 'alt'], ['altimeter', 'alt', { style: 'drum' }], ['altimeter', 'baro', { style: 'drum' }], ['heading', 'hdg']]) {
    const g = { type, options }, seen = {}, c = canvas(), again = () => { const before = c.calls, did = redraw(c, 200, 200, g, { V }, seen); assert.equal(c.calls > before, did); return did; };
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

const NAV = { hdg: 90, hdgBug: 100, nav1Obs: 20, nav1Cdi: 30, nav1Gsi: 5, nav1ToFrom: 1, nav1HasNav: 1, nav1HasGs: 1, nav2Obs: 40, nav2Cdi: -30, nav2ToFrom: 2, nav2HasNav: 1,
  gpsObs: 60, gpsCdi: 10, gpsGsi: 3, gpsToFrom: 1, gpsHasNav: 1, gpsHasGs: 1, gpsDist: 9, gpsDrives: 1, navSelected: 2 };
test('a VOR indicator and an HSI: the radio or the GPS they are set to, or what the cockpit shows', () => {
  /// Which values are read for these options, without their ends: nav1Obs is nav1.
  const source = (type, options, values = {}) => {
    const read = new Set(), all = { ...NAV, ...values };
    redraw(canvas(), 200, 200, { type, options }, { V: { live: true, get: (k, fb = 0) => (read.add(k), all[k] ?? fb), knows: () => true } }, {});
    return [...new Set([...read].map((k) => /^(nav\d|gps)[A-Z]/.exec(k)?.[1]).filter(Boolean))].filter((s) => read.has(`${s}Obs`)).join();
  };
  for (const type of ['cdi', 'hsi']) {
    assert.equal(source(type, {}), 'nav1', 'as before there was a choice');
    assert.equal(source(type, { nav: 1 }), 'nav1');
    assert.equal(source(type, { nav: 2 }), 'nav2');
    assert.equal(source(type, { source: 'gps' }), 'gps');
    assert.equal(source(type, { source: 'gps' }, { gpsDrives: 0 }), 'gps', 'whatever the CDI key says');
    assert.equal(source(type, { source: 'auto' }), 'gps');
    assert.equal(source(type, { source: 'auto' }, { gpsDrives: 0 }), 'nav2');
    assert.equal(source(type, { source: 'auto' }, { gpsDrives: 0, navSelected: 1 }), 'nav1');
    assert.equal(source(type, { source: 'auto' }, { gpsDrives: 0, navSelected: 0 }), 'nav1', 'an aircraft that does not say which');
    assert.equal(source(type, { source: 'later', nav: 2 }), 'nav2', 'a source of a newer version: the radio');
  }
});

test('a VOR indicator and an HSI: drawn again for the values of their source only', () => {
  for (const [type, options, own, others] of [['cdi', { nav: 1 }, 'nav1', 'gps'], ['cdi', { source: 'gps' }, 'gps', 'nav1'], ['hsi', { source: 'gps' }, 'gps', 'nav1'], ['hsi', { nav: 1 }, 'nav1', 'gps']]) {
    const values = { ...NAV }, V = { live: true, get: (k, fb = 0) => values[k] ?? fb, knows: () => true }, seen = {}, c = canvas();
    const again = () => redraw(c, 200, 200, { type, options }, { V }, seen);
    assert.deepEqual([again(), again()], [true, false], type);
    for (const k of ['Obs', 'Cdi', 'Gsi', 'ToFrom', 'HasNav', 'HasGs']) {
      values[others + k] = 77;
      assert.equal(again(), false, `${type} ${own}: ${others + k}`);
    }
    values.gpsDist = 8.9;
    assert.equal(again(), false, `${type}: the distance is not on it`);
    for (const [k, v] of [['Obs', 200], ['Cdi', -50], ['Gsi', 60], ['ToFrom', 2], ['HasGs', 0], ['HasNav', 0]]) {
      values[own + k] = v;
      assert.deepEqual([again(), again()], [true, false], `${type}: ${own + k}`);
    }
  }
});

test('the needles point to where the course and the glide path are (measured in the sim, on an ILS and a GPS approach)', () => {
  /// The lines and the filled shapes: each as its points.
  const shapes = (type, values) => {
    const all = { hdg: 0, nav1Obs: 0, nav1HasNav: 1, nav1ToFrom: 1, nav1HasGs: 1, ...values }, out = [];
    let points = [];
    const c = { beginPath: () => (points = []), moveTo: (x, y) => points.push([x, y]), lineTo: (x, y) => points.push([x, y]), stroke: () => out.push(points), fill: () => out.push(points), fillRect: (x, y, w, h) => out.push([[x, y], [x + w, y + h]]) };
    redraw(new Proxy(c, { get: (t, k) => (/Gradient$/.test(String(k)) ? () => ({ addColorStop() {} }) : t[k] ?? (() => {})), set: (t, k, v) => ((t[k] = v), true) }), 400, 400, { type, options: { nav: 1 } }, { V: { live: true, get: (k, fb = 0) => all[k] ?? fb, knows: () => true } }, {});
    return out;
  };
  const near = (a, b) => Math.abs(a - b) < 0.01, some = (list, ...points) => list.some((s) => points.every(([x, y], i) => s[i] && near(s[i][0], x) && near(s[i][1], y)));
  // Above the glide path and left of the course: the sim says more than 0 for both. Fly down and to the right.
  const over = { nav1Cdi: 63.5, nav1Gsi: 63.5 };
  assert.ok(some(shapes('cdi', over), [55, -120], [55, 120]), 'the course is to the right');
  assert.ok(some(shapes('cdi', over), [-120, 55], [120, 55]), 'the glide path is below');
  assert.ok(some(shapes('hsi', over), [32, -58], [40, 58]), 'HSI: the course is to the right');
  assert.ok(some(shapes('hsi', over), [-85, 25]), 'HSI: the glide path is below');
  assert.ok(some(shapes('cdi', { nav1Gsi: -127 }), [-120, -110], [120, -110]), 'far under it: the needle is up');
  assert.ok(some(shapes('hsi', { nav1Gsi: -127 }), [-85, -50]));
});

test('no signal or no route: a red flag, and the HSI has no deviation bar and no glide path', () => {
  /// The colours that something is filled with.
  const fills = (type, options, values) => {
    const used = [], all = { ...NAV, ...values };
    const c = new Proxy({}, { get: (t, k) => (/Gradient$/.test(String(k)) ? () => ({ addColorStop() {} }) : k === 'fillRect' ? () => used.push(`rect ${t.fillStyle}`) : k === 'fill' ? () => used.push(t.fillStyle) : k in t ? t[k] : () => {}), set: (t, k, v) => ((t[k] = v), true) });
    redraw(c, 200, 200, { type, options }, { V: { live: true, get: (k, fb = 0) => all[k] ?? fb, knows: () => true } }, {});
    return used.map(String); // (a gradient is no colour)
  };
  const red = '#e0322b', magenta = '#e868e0', count = (l, f) => l.filter((x) => x === f).length, bars = (l) => count(l, `rect ${magenta}`);
  for (const off of [{ gpsHasNav: 0 }, { gpsToFrom: 0 }]) {
    assert.ok(fills('cdi', { source: 'gps' }, off).includes(`rect ${red}`));
    assert.ok(fills('hsi', { source: 'gps' }, off).includes(red));
    assert.equal(bars(fills('hsi', { source: 'gps' }, off)), 1, 'only the tail of the course pointer');
    assert.equal(count(fills('hsi', { source: 'gps' }, off), magenta), 1, 'only its head, no diamond');
  }
  assert.ok(fills('cdi', { nav: 3 }, {}).includes(`rect ${red}`), 'a radio that does not exist, from a layout made by hand');
  assert.equal(bars(fills('hsi', { source: 'gps' }, {})), 2);
  assert.equal(count(fills('hsi', { source: 'gps' }, {}), magenta), 2);
  assert.ok(![...fills('hsi', { source: 'gps' }, {}), ...fills('cdi', { source: 'gps' }, {})].some((f) => f.includes(red)));
});

test('a gauge that creeps is drawn as soon as the change can be seen', () => {
  const V = { live: true, v: 100, get: (k, fb = 0) => (k === 'ias' ? V.v : fb), knows: () => false }, seen = {}, c = canvas(), g = { type: 'asi', options: {} };
  let times = 0;
  for (let i = 0; i < 1000; i++) { V.v += 0.0001; if (redraw(c, 200, 200, g, { V }, seen)) times++; }
  assert.ok(times > 5 && times < 20, `${times} times for a tenth of a knot in 1000 steps`);
});

/// The texts of an altimeter: [text, x, y].
function altimeter(alt, options, baro = 29.92) {
  const out = [], gradient = { addColorStop() {} };
  const c = { fillText: (s, x, y) => out.push([s, x, y]), createLinearGradient: () => gradient, createRadialGradient: () => gradient };
  redraw(new Proxy(c, { get: (t, k) => t[k] ?? (() => {}), set: () => true }), 400, 400, { type: 'altimeter', options }, { V: { live: true, get: (k) => ({ alt, baro })[k], knows: () => true } }, {});
  return out;
}
test('the altimeter with a drum: the counter reads the height, and turns on like the one of an aircraft', () => {
  /// What stands in the middle of the window, from left to right; ~ after a reel that is on its way to the next number; / for the stripes.
  const reads = (alt) => [-84, -37, 10, 71].map((x) => {
    const [s, , y] = altimeter(alt, { style: 'drum' }).filter((t) => t[1] === x && Math.abs(t[2] + 54) < (x === 71 ? 20.01 : 26.01)).sort((a, b) => b[2] - a[2])[0] ?? ['/', x, -54];
    return Math.abs(y + 54) < 0.01 ? s : `${s}~`;
  }).join(' ');
  // KEEP IN SYNC with client/test/gauge_render_test.dart (the same heights)
  assert.equal(reads(0), '/ 0 0 00');
  assert.equal(reads(34020), '3 4 0 20');
  assert.equal(reads(12340), '1 2 3 40');
  assert.equal(reads(950), '/ 0 9 40~', 'half way from 40 to 60');
  assert.equal(reads(980), '/ 0 9 80', 'the hundreds still stand');
  assert.equal(reads(985), '/ 0~ 9~ 80~', 'and turn with the last 20 feet');
  assert.equal(reads(19985), '1~ 9~ 9~ 80~');
  assert.equal(reads(20000), '2 0 0 00');
  assert.equal(reads(100000), '/ 0 0 00');
  assert.equal(reads(-260), 'NEG 0 2 60');
  assert.equal(reads(-0.3), '/ 0 0 00~', 'at sea level, where the sim is never quite still');
});
/// Is the picture of a gauge bright at a point? (From the middle of a picture of 400 by 400.)
function bright(type, options, values) {
  const c = createCanvas(400, 400).getContext('2d');
  redraw(c, 400, 400, { type, options }, { V: { live: true, get: (k, fb = 0) => values[k] ?? fb, knows: () => true } }, {});
  const px = c.getImageData(0, 0, 400, 400).data;
  return (x, y) => px[((200 + y) * 400 + 200 + x) * 4 + 1] > 120;
}
test('the altimeter with a drum: the needle, the numbers around, the stripes and NEG', () => {
  // KEEP IN SYNC with client/test/gauge_render_test.dart (the same points)
  const at = { 4250: [118, 0], 4500: [0, 118], 4750: [-118, 0] }; // between the numbers, where the face is dark
  for (const [alt, [x, y]] of Object.entries(at)) for (const other of Object.keys(at)) assert.equal(bright('altimeter', { style: 'drum' }, { alt: +other })(x, y), other === alt, `the needle at ${other} feet, seen at ${x},${y}`);
  const [, x, y] = altimeter(4500, { style: 'drum' }).find((t) => t[0] === '5' && t[2] > 100);
  assert.deepEqual([Math.round(x), Math.round(y)], [0, 141], 'the 5 is at the bottom');
  // Bright points in the first reel, above the middle, where NEG does not reach: some of 68 for the stripes.
  const marks = (alt) => { const b = bright('altimeter', { style: 'drum' }, { alt }); let n = 0; for (let py = -74; py <= -68; py += 2) for (let px = -100; px <= -68; px += 2) if (b(px, py)) n++; return n; };
  assert.ok(marks(4500) >= 10 && marks(4500) <= 50, `${marks(4500)}`);
  assert.equal(marks(-260), 0);
});
test('the other needles are as thick near the middle as they were', () => {
  assert.ok(bright('vsi', {}, { vs: 0 })(-60, 4), 'a vertical speed of 0 points to the left');
});
test('the altimeter with a drum: the pressure in both units; without that setting the three needles stay', () => {
  const texts = (options, baro) => altimeter(4500, options, baro).map((t) => t[0]);
  assert.ok(['1013', '29.92'].every((s) => texts({ style: 'drum' }).includes(s)));
  assert.ok(['1030', '30.42'].every((s) => texts({ style: 'drum' }, 30.42).includes(s)));
  for (const options of [undefined, {}, { style: 'later' }]) assert.ok(texts(options).includes('100 FEET') && !texts(options).includes('MB'));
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

test('what stays the same of a gauge is kept as a picture, and made again when it changes', (t) => {
  const made = [];
  globalThis.document = { createElement: () => { const c = createCanvas(1, 1); made.push(c); return c; } };
  t.after(() => delete globalThis.document);
  const speeds = { ias: 90, vs0: 40, vs1: 48, vne: 163, vfe: 85, vno: 129 }, V = { live: true, get: (k, fb = 0) => speeds[k] ?? fb, knows: () => true };
  /// The picture after these changes, one by one, on one canvas; or drawn at once on an empty one.
  const pixels = (cv) => Buffer.from(cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data), g = { type: 'asi', options: {} };
  const cv = createCanvas(400, 400), seen = {}, step = (more, options = g) => { Object.assign(speeds, more); redraw(cv.getContext('2d'), 200, 200, options, { V, dpr: 2 }, seen); };
  const anew = (options = g) => { const c = createCanvas(400, 400); redraw(c.getContext('2d'), 200, 200, options, { V, dpr: 2 }, {}); return pixels(c); };
  step({}); assert.equal(made.length, 0, 'drawn once: no picture is kept');
  for (const ias of [91, 120, 60]) { step({ ias }); assert.ok(pixels(cv).equals(anew()), `the needle at ${ias}`); }
  assert.equal(made.length, 1);
  step({ vne: 200 }); assert.ok(pixels(cv).equals(anew()), 'another aircraft: other arcs');
  for (const ias of [70, 80]) { step({ ias }); assert.ok(pixels(cv).equals(anew())); }
  const vsi = { type: 'vsi', options: {} };
  step({}, vsi); assert.ok(pixels(cv).equals(anew(vsi)), 'another gauge in its place');
  for (const vs of [100, 200]) { step({ vs }, vsi); assert.ok(pixels(cv).equals(anew(vsi))); }
  assert.equal(made.length, 1, 'one picture for each piece, used again');
});

test('every gauge, and a component with still parts, looks the same with its kept picture', (t) => {
  let made = 0, refuse = false;
  globalThis.document = { createElement: () => { made++; const c = createCanvas(1, 1); if (refuse) c.getContext = () => null; return c; } };
  t.after(() => { delete globalThis.document; delete globalThis.CockpitGauges; });
  globalThis.CockpitGauges = window.CockpitGauges;
  for (const f of ['kit', 'components']) new Function('window', 'globalThis', fs.readFileSync(new URL(`../public/${f}.js`, import.meta.url), 'utf8'))(window, window);
  const pixels = (cv) => Buffer.from(cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data);
  let at = 0; // every value moves with it
  const V = { live: true, get: (k, fb = 0) => (/^v(s\d|ne|fe|no)$/.test(k) ? fb : at), knows: () => true, raw: () => at };
  const red = createCanvas(4, 4), part = (x, more) => ({ type: 'rect', x, y: 10, w: 30, h: 60, fill: '#456', ...more });
  red.getContext('2d').fillStyle = '#f00'; red.getContext('2d').fillRect(0, 0, 4, 4);
  let here = null; // the picture in the component: comes later
  const def = { width: 200, height: 100, areas: [], parts: [part(0), part(20, { fill: '#a52', opacity: 0.5 }), { type: 'image', asset: 'a.png', x: 40, y: 0, w: 50, h: 50 }, part(60, { fill: '#2a5' }), part(150), part(90, { bind: { rotate: { v: 'x' } } }), part(170, { fill: '#fff' })] };
  const comp = (cv, seen) => window.CockpitComponents.redraw(cv.getContext('2d'), 200, 200, def, V, { picture: () => here, dpr: 2 }, seen);
  const all = Object.fromEntries(['asi', 'attitude', 'altimeter', 'turn', 'heading', 'vsi', 'dial', 'cdi', 'hsi', 'adf', 'clock'].map((type) => [type, { type, options: { var: 'rpm', max: 300, zone: 'zulu' } }]).map(([type, g]) => [type, (cv, seen) => redraw(cv.getContext('2d'), 200, 200, g, { V, dpr: 2 }, seen)]));
  for (const [name, paint] of Object.entries({ ...all, component: comp })) {
    const cv = createCanvas(400, 400), seen = {}, before = made;
    here = null;
    for (const now of [10, 25, 47, 80, 120, 121]) {
      at = now;
      if (now === 47) here = red;
      const anew = createCanvas(400, 400);
      paint(cv, seen); paint(anew, {});
      assert.ok(pixels(cv).equals(pixels(anew)), `${name} at ${now}`);
    }
    assert.ok(made === before + 1 || ['cdi', 'adf'].includes(name), `${name}: kept`); // (their card turns: another face every time here)
  }
  // A browser with no memory left for one more canvas: drawn without it.
  refuse = true;
  const cv = createCanvas(400, 400), seen = {};
  for (at = 10; at < 13; at++) all.asi(cv, seen);
  const anew = createCanvas(400, 400); at = 12; all.asi(anew, {});
  assert.ok(pixels(cv).equals(pixels(anew)));
});

test('options edited in place (the editor): key says that they changed', () => {
  const g = { type: 'label', options: { text: 'NAV' } }, seen = {}, c = canvas(), again = () => redraw(c, 80, 40, g, { key: JSON.stringify(g.options) }, seen);
  assert.deepEqual([again(), again()], [true, false]);
  g.options.text = 'COM';
  assert.deepEqual([again(), again()], [true, false]);
  g.type = 'panel';
  assert.equal(again(), true);
});
