// People's own components: public/components.js (fields, sums), src/components.mjs (checks, store, files).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ComponentStore, problems, validate } from '../src/components.mjs';
import { LayoutStore } from '../src/layouts.mjs';
import { compile } from '../src/values.mjs';
import { FILE as DRAWN, drawn } from './component-drawn.mjs';

const C = globalThis.CockpitComponents, KIT = globalThis.CockpitKit;
const cases = JSON.parse(fs.readFileSync(new URL('./component-cases.json', import.meta.url), 'utf8'));
const scratch = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-components-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const lamp = (more = {}) => ({
  id: 'lamp', name: 'Lamp', width: 100, height: 50,
  fields: [{ id: 'value', name: 'Value', kind: 'value', value: '[LIGHT NAV, bool]' }, { id: 'on', kind: 'number', value: '1' }, { id: 'label', value: 'NAV' }],
  parts: [{ type: 'rect', x: 0, y: 0, w: 100, h: 50, bind: { fill: { v: '$value', map: [[0, '#222222'], ['$on', '#20c060']] } } }, { type: 'text', x: 5, y: 5, w: 90, h: 40, text: '${label} LT' }],
  areas: [{ type: 'press', x: 0, y: 0, w: 100, h: 50, events: ['L:$label:!'] }],
  ...more,
});

test('the sums shared with the display app', () => {
  for (const c of cases.map) assert.deepEqual(C.mapValue(c.map, c.v, c.step), c.out, JSON.stringify(c));
  for (const c of cases.format) assert.equal(C.format(c.v, c.o), c.out, JSON.stringify(c));
  for (const c of cases.choose) assert.equal(C.choose(c.area, c.now, ...c.at), c.out, JSON.stringify(c));
  for (const c of cases.position) assert.equal(C.positionOf({ positions: c.values.map((value) => ({ value })) }, c.v), c.out, JSON.stringify(c));
  for (const c of cases.touched) { const { x, y, w, h } = C.touched(c.area, ...c.size); assert.deepEqual([x, y, w, h], c.out, JSON.stringify(c)); }
  for (const c of cases.slide) assert.equal(C.slide(c.area, c.value, ...c.by), c.out, JSON.stringify(c));
  for (const c of cases.event) assert.equal(C.eventWith(c.event, c.v), c.out, JSON.stringify(c));
});

test('fields: filled in everywhere, numbers become numbers, unknown $names stay', () => {
  const d = C.resolve(validate(lamp()), { on: '2', label: 'A$B' });
  assert.deepEqual(d.parts[0].bind.fill, { v: '[LIGHT NAV, bool]', map: [[0, '#222222'], [2, '#20c060']] });
  assert.equal(d.parts[1].text, 'A$B LT');
  assert.deepEqual(d.areas[0].events, ['L:A$B:!']);
  assert.deepEqual(C.formulas(d), ['[LIGHT NAV, bool]']);
  const wide = C.resolve({ width: 10, height: 10, fields: [{ id: 'w', value: '30' }], parts: [{ type: 'rect', x: '$w', y: '$nope', w: 5, h: 5 }] });
  assert.equal(wide.parts[0].x, 30);
  assert.equal(wide.parts[0].y, 0, 'not a number: 0, not a word in a sum');
  assert.equal(C.resolve(lamp(), { constructor: 'x' }).parts[1].text, 'NAV LT');
});

test('only what is known is kept, and wrong things are refused with a reason', () => {
  const c = validate(lamp({ evil: 1, parts: [{ type: 'rect', x: 1, y: 2, w: 3, h: 4, onclick: 'x', shade: 'nope', fill: '#fff', bind: { rotate: { v: ' ' }, evil: { v: '1' } } }] }));
  assert.deepEqual(c.parts, [{ type: 'rect', x: 1, y: 2, w: 3, h: 4, fill: '#fff' }]);
  assert.equal(c.evil, undefined);
  for (const [more, why] of [
    [{ id: 'A b' }, /component id/], [{ width: 1 }, /width must be/], [{ parts: [{ type: 'script' }] }, /unknown part/], [{ areas: [{ type: 'x' }] }, /unknown touch area/],
    [{ parts: [{ type: 'rect', fill: 'url(x)' }] }, /colour/], [{ parts: [{ type: 'rect', x: 'abc' }] }, /number from/], [{ parts: Array(201).fill({ type: 'rect' }) }, /at most 200/],
    [{ parts: [{ type: 'image', asset: '../../secret.png' }] }, /not a picture/], [{ fields: [{ id: 'A B' }] }, /short name/], [{ fields: [{ id: 'a' }, { id: 'a' }] }, /same short name/],
    [{ parts: [{ type: 'path', points: [[1]] }] }, /two numbers/], [{ areas: [{ type: 'press', events: [''] }] }, /event name/],
  ]) assert.throws(() => validate(lamp(more)), why, JSON.stringify(more).slice(0, 80));
  assert.throws(() => validate(null), /object/);
});

test('problems: formulas and events that will not work, with the fields filled in', () => {
  assert.deepEqual(problems(validate(lamp())), []);
  const p = problems(validate(lamp()), { value: '[LIGHT NAV', label: 'a;b' });
  assert.equal(p.length, 2);
  assert.match(p[0], /"\]" is missing/);
  assert.match(p[1], /not an event/);
});

test('every component that comes with CockpitCast is valid and has no problems', () => {
  const { components } = JSON.parse(fs.readFileSync(new URL('../defaults/components.json', import.meta.url), 'utf8'));
  assert.ok(components.length >= 10);
  assert.equal(new Set(components.map((c) => c.id)).size, components.length);
  for (const c of components) {
    assert.deepEqual(validate(c), c, `${c.id}: as the store would keep it`);
    assert.deepEqual(problems(c), [], c.id);
    assert.ok(c.group, `${c.id} has a group`);
  }
});

// Every ready-made part, in each of its kinds, as the editor adds it.
const kitParts = Object.entries(KIT.PARTS).flatMap(([kit, k]) => (k.fields.find(([f]) => f === 'look')?.[3].map(([look]) => ({ look })) ?? [{}]).map((o) => ({ type: 'kit', kit, x: 10, y: 20, w: k.w, h: k.h, ...k.set, ...o })));
const whole = (...parts) => validate({ id: 'c', width: 200, height: 200, parts });

test('the ready-made parts: kept as they are, drawn as simple parts with plain colours', () => {
  for (const p of kitParts) {
    const c = whole(p), name = `${p.kit} ${p.look ?? ''}`;
    assert.deepEqual(c.parts[0], p, `${name}: every setting is known`);
    assert.deepEqual(problems(c), [], name);
    const { parts } = C.resolve(c);
    assert.ok(parts.length, name);
    // What a screen gets passes the same checks as simple parts people draw: nothing in it is new to the app.
    assert.deepEqual(whole(...parts).parts, JSON.parse(JSON.stringify(parts)), name);
    assert.ok(!/"(?:@|kit)/.test(JSON.stringify(parts)), `${name}: only simple parts and plain colours`);
  }
  assert.throws(() => whole({ type: 'kit', kit: 'spoon' }), /unknown ready-made part "spoon"/);
  assert.throws(() => whole({ type: 'kit', kit: 'constructor' }), /unknown/);
  assert.throws(() => whole({ type: 'kit', kit: 'lamp', color: '@nocolour' }), /colour/);
  assert.equal(whole({ type: 'kit', kit: 'lamp', spoon: 1 }).parts[0].spoon, undefined);
});

test('a field may use the fields before it, and nothing goes round in a circle', () => {
  const lit = JSON.parse(fs.readFileSync(new URL('../defaults/components.json', import.meta.url))), button = (lit.components ?? lit).find((c) => c.id === 'lit-button');
  const f = C.formulas(C.resolve(button, { control: 'B:AIRLINER_WING_ICE' }));
  assert.ok(f.some((x) => x.includes('[B:AIRLINER_WING_ICE]')) && !f.some((x) => x.includes('ENG1')), 'the light goes with the control');
  const c = { id: 'c', width: 100, height: 100, fields: [{ id: 'a', value: '$b' }, { id: 'b', value: '$a$a' }, { id: 'c', value: '$c $b' }], parts: [{ type: 'text', text: '$c' }] };
  assert.equal(C.fill(c).parts[0].text, '$c $b$b');
});

test('a value inside a longer formula counts as one value; a control inside brackets stays a name', () => {
  const f = (value, v, kind = 'value') => C.fill({ width: 9, height: 9, fields: [{ id: 'v', kind, value: v }], parts: [{ type: 'text', value, text: '$v' }] }).parts[0];
  for (const [formula, v, result] of [['$v * 2', '1 + 2', 6], ['$v * 2', '1 ? 5 : 6', 10], ['10 - $v', '-5', 15], ['$v', '1 + 2', 3], [' $v ', '1 + 2', 3], ['($v) * 2', '1 + 2', 6]]) assert.equal(compile(f(formula, v).value).eval(() => 0), result, formula);
  assert.equal(f('[$v] > 1', 'B:FUEL', 'control').value, '[B:FUEL] > 1');
  assert.equal(f('$v > 1', '[L:A]').value, '[L:A] > 1');
  assert.equal(f('$v', '1 + 2').text, '1 + 2', 'words stay as they are');
  // A value that uses another value.
  const c = { width: 9, height: 9, fields: [{ id: 'a', kind: 'value', value: '1 + 2' }, { id: 'b', kind: 'value', value: '$a * 2' }], parts: [{ type: 'text', value: '$b * 10' }] };
  assert.equal(compile(C.fill(c).parts[0].value).eval(() => 0), 60);
});

test('screens get only colours like #20c060, and touch areas that lie on the component', () => {
  const draw = (color, theme) => C.resolve({ width: 100, height: 50, fields: [{ id: 'c', kind: 'color', value: color }], parts: [{ type: 'rect', x: 0, y: 0, w: 1, h: 1, fill: '$c', bind: { stroke: { v: '[L:X]', map: [[0, '$c'], [1, 5]] } } }] }, {}, theme).parts[0];
  for (const [c, out] of [['#20c060', '#20c060'], ['#abc', '#abc'], ['#20c06080', '#20c06080'], ['none', 'none'], ['red', 'none'], ['', 'none'], ['#12', 'none'], ['url(x)', 'none']]) { assert.equal(draw(c).fill, out, c); assert.deepEqual(draw(c).bind.stroke.map, [[0, out], [1, 'none']]); }
  assert.match(draw('@green').fill, /^#[0-9a-f]{6}$/i);
  const on = (x, y, w, h) => C.resolve({ width: 100, height: 50, areas: [{ type: 'press', x, y, w, h }] }).areas.map((a) => [a.x, a.y, a.w, a.h]);
  assert.deepEqual(on(10, 10, 20, 20), [[10, 10, 20, 20]]);
  assert.deepEqual(on(-10, -5, 200, 20), [[0, 0, 100, 15]]);
  assert.deepEqual(on(90, 40, 20, 20), [[90, 40, 10, 10]]);
  assert.deepEqual(on(100, 0, 20, 20), []);
});

test('drawn again only when something in it has changed', () => {
  const values = { a: 1, b: 1 }, V = { live: true, get: (f) => values[f] ?? 0 }, all = { a: null };
  const picture = (a) => all[a];
  const def = { width: 10, height: 10, parts: [{ type: 'text', value: 'a', x: 0, y: 0, w: 9, h: 9 }, { type: 'image', asset: 'a', x: 0, y: 0, w: 9, h: 9 }], areas: [{ type: 'press', x: 0, y: 0, w: 5, h: 5 }] };
  const canvas = () => new Proxy({ measureText: () => ({ width: 1 }) }, { get: (o, k) => o[k] ?? (() => {}), set: () => true });
  let c = canvas();
  const seen = {}, again = (o = {}) => C.redraw(c, o.w ?? 10, 10, o.def ?? def, V, { picture, lit: o.lit ?? [], dpr: o.dpr ?? 1 }, seen);
  const once = (what, o) => { assert.equal(again(o), true, what); assert.equal(again(o), false, `${what}: once`); };
  once('the first time');
  values.b = 2;
  assert.equal(again(), false, 'a value it does not show');
  values.a = 2; once('its value');
  all.a = { width: 5, height: 5 }; once('its picture came');
  V.live = false; once('the host is lost');
  V.live = true; once('and is there again');
  once('a finger on it', { lit: [{ area: def.areas[0], how: 'pressed' }] });
  once('another mark', { lit: [{ area: def.areas[0], how: 'selected' }] });
  once('the outer ring of a knob', { lit: [{ area: def.areas[0], how: 'outer' }] });
  once('its inner ring', { lit: [{ area: def.areas[0], how: 'inner' }] });
  once('none');
  once('larger', { w: 20 });
  once('a screen with smaller pixels', { w: 20, dpr: 2 });
  once('another component', { w: 20, dpr: 2, def: { ...def } });
  once('as before');
  c = canvas(); once('another canvas, which is empty');
  // (touch.js gives a slider's area as a copy that reaches further.)
  once('one slider', { lit: [{ area: { ...def.areas[0] }, how: 'pressed' }] });
  once('another slider', { lit: [{ area: { ...def.areas[0], x: 5 }, how: 'pressed' }] });
  // A part that does not show: what decides that is watched, and what it would show too once it does.
  values.on = 0;
  const hidden = { ...def, parts: [{ ...def.parts[0], bind: { show: { v: 'on' } } }] };
  once('hidden', { def: hidden });
  values.on = 1; once('shown', { def: hidden });
  values.a = 3; once('its value', { def: hidden });
});

test('values of the sim are never quite still: only what can be seen counts', () => {
  const values = { v: 24.31, on: 0, turn: 10 }, V = { live: true, get: (f) => values[f] ?? 0 }, seen = {}, part = { x: 0, y: 0, w: 9, h: 9 };
  const c = new Proxy({ measureText: () => ({ width: 1 }) }, { get: (o, k) => o[k] ?? (() => {}), set: () => true });
  const def = { width: 10, height: 10, areas: [], parts: [
    { ...part, type: 'text', value: 'v', decimals: 1 },
    { ...part, type: 'rect', fill: '#000000', bind: { fill: { v: 'on', map: [[0, '#000000'], [1, '#20c060']] }, opacity: { v: 'on', map: [[0, 0.5], [1, 1]], step: true } } },
    { ...part, type: 'rect', fill: '#ffffff', bind: { rotate: { v: 'turn' } } },
  ] };
  const again = () => C.redraw(c, 10, 10, def, V, {}, seen);
  assert.equal(again(), true);
  let times = 0;
  for (let i = 0; i < 100; i++) { values.v = 24.31 + 0.02 * Math.sin(i); values.turn = 10 + 0.004 * Math.sin(i); values.on = 0.0001 * Math.random(); if (again()) times++; }
  assert.equal(times, 0, 'a noisy number that reads the same, and a needle that shakes less than anyone sees');
  values.v = 24.36; assert.deepEqual([again(), again()], [true, false], 'another digit');
  values.turn = 10.02; assert.deepEqual([again(), again()], [true, false], 'the needle moves');
  for (let i = 0; i < 10; i++) { values.turn += 0.005; times += again(); }
  assert.ok(times >= 3, 'a needle that creeps');
  // The last bit of the way turns the light on, however small it is.
  values.on = 0.99999; again();
  values.on = 1; assert.deepEqual([again(), again()], [true, false], 'the step of a table');
});

test('fields used many times do not make a small component a huge one', (t) => {
  const many = '$a'.repeat(3), fields = [{ id: 'a', kind: 'value', value: 'x'.repeat(400) }], parts = Array.from({ length: 60 }, () => ({ type: 'rect', bind: Object.fromEntries(['rotate', 'x', 'y', 'opacity', 'show', 'reveal', 'fill', 'stroke', 'color'].map((k) => [k, { v: many }])) }));
  assert.ok(C.fill({ fields, parts }).parts[0].bind.rotate.v.length <= 1000);
  // A component this heavy is not kept; one that gets so on a layout is left out, and the others still come.
  const heavy = { id: 'heavy', width: 100, height: 100, fields, parts: Array.from({ length: 199 }, () => ({ x: 0, y: 0, w: 9, h: 9, ...parts[0] })) };
  assert.throws(() => validate(heavy), /too large with its fields/);
  const dir = scratch(t), store = new ComponentStore(dir), layouts = new LayoutStore(dir);
  store.save({ ...heavy, fields: [{ id: 'a', kind: 'value', value: '1' }] });
  const item = (id, values) => ({ id, type: 'component', x: 0, y: 0, w: 10, h: 10, options: { component: id === 'k' ? 'knob' : 'heavy', values } });
  const l = layouts.validate({ id: 'p', name: 'P', width: 500, height: 500, gauges: [item('h', { a: 'x'.repeat(400) }), item('k'), ...Array.from({ length: 100 }, (_, i) => item(`h${i}`, { a: `${i}` }))] });
  const [shown] = store.expand([l]);
  assert.equal(shown.gauges[0].options.def, null);
  assert.ok(shown.gauges[1].options.def.parts.length);
  assert.ok(JSON.stringify(shown).length < 10 * 1024 * 1024);
});

test('a ready-made part moves and shows as one', () => {
  const bind = { rotate: { v: '[L:A]' }, y: { v: '[L:Y]' }, show: { v: '[L:S]' } };
  const knob = C.resolve(whole({ type: 'kit', kit: 'knob', look: 'pointer', x: 0, y: 0, w: 60, h: 60, opacity: 0.5, bind })).parts;
  assert.ok(knob.every((p) => p.bind.show.v === '[L:S]' && p.opacity === 0.5));
  assert.equal(knob[0].bind.rotate, undefined, 'its foot stays, and the light on it');
  assert.ok(knob.slice(1).every((p) => p.bind.rotate.v === '[L:A]' && p.bind.y.v === '[L:Y]' && p.pivot[0] === 30 && p.pivot[1] === 30), 'the rest turns around one point');
  // What shows only sometimes by itself: both must be so.
  const lever = C.resolve(whole({ type: 'kit', kit: 'toggle', value: '[L:T]', bind: { show: { v: '[L:S]' } } })).parts;
  assert.ok(lever.some((p) => p.bind?.show.v === '([L:S]) && (([L:T]) > 0.75)'));
  // A colour followed from outside goes to the part that has the colour.
  const lamp = C.resolve(whole({ type: 'kit', kit: 'lamp', value: '0', bind: { color: { v: '[L:C]', map: [[0, '@off'], [1, '@red']] } } })).parts;
  assert.equal(lamp.at(-1).bind.fill.v, '[L:C]');
  assert.equal(lamp.at(-1).bind.fill.map[1][1], KIT.COLORS.red);
});

// A component inside a component (a "group").
const defaults = JSON.parse(fs.readFileSync(new URL('../defaults/components.json', import.meta.url), 'utf8')).components;
const inside = (c, more = {}) => ({ type: 'group', name: c.name, x: 0, y: 0, w: c.width, h: c.height, width: c.width, height: c.height, theme: c.theme, fields: c.fields, parts: c.parts, areas: c.areas, ...more });

test('a component inside a component: kept with its own fields, checked as strictly, not endlessly deep', () => {
  const c = whole(inside(lamp(), { evil: 1, x: 5 }));
  assert.deepEqual(validate(c), c);
  assert.equal(c.parts[0].x, 5);
  assert.equal(c.parts[0].evil, undefined);
  assert.equal(c.parts[0].fields.length, 3);
  assert.throws(() => whole(inside(lamp({ parts: [{ type: 'script' }] }))), /unknown part/);
  assert.throws(() => whole(inside(lamp({ areas: [{ type: 'press', events: [''] }] }))), /event name/);
  assert.match(problems(whole(inside(lamp({ areas: [{ type: 'press', events: ['a;b'] }] }))))[0], /not an event/);
  let deep = inside(lamp());
  for (let i = 0; i < 6; i++) deep = inside({ width: 10, height: 10, fields: [], areas: [], parts: [deep] });
  assert.throws(() => whole(deep), /deep/);
});

test('a component inside a component: screens get simple parts and touch areas, each in its place', () => {
  const g = (x, label) => inside(lamp({ fields: lamp().fields.map((f) => (f.id === 'label' ? { ...f, value: label } : f)) }), { x, y: 10, w: 200, h: 100 });
  const c = validate({ id: 'c', width: 500, height: 200, fields: [{ id: 'label', value: 'OUT' }], parts: [g(0, 'A'), g(250, '$label'), { type: 'rect', x: 1, y: 1, w: 1, h: 1 }], areas: [{ type: 'press', x: 0, y: 0, w: 5, h: 5, events: ['OWN'] }] });
  const d = C.resolve(c);
  assert.deepEqual(d.parts.map((p) => p.type), ['rect', 'text', 'rect', 'text', 'rect']);
  assert.deepEqual([d.parts[1].text, d.parts[3].text], ['A LT', 'OUT LT'], 'each has its own values; a value may use a field of the one around it');
  assert.deepEqual([d.parts[3].x, d.parts[3].y, d.parts[3].w, d.parts[3].size], [260, 20, 180, 40], 'twice as large, with the size a text has when it says none');
  assert.deepEqual(d.areas.map((a) => [a.x, a.y, a.w, a.h, a.events[0]]), [[0, 10, 200, 100, 'L:A:!'], [250, 10, 200, 100, 'L:OUT:!'], [0, 0, 5, 5, 'OWN']], 'its own areas last: over the others');
  assert.deepEqual(C.formulas(d), ['[LIGHT NAV, bool]']);
  // Not wider than its shape: in the middle of its box, like a component on a layout.
  const [p] = C.resolve(whole(inside(lamp(), { x: 0, y: 0, w: 100, h: 150 }))).parts;
  assert.deepEqual([p.x, p.y, p.w, p.h], [0, 50, 100, 50]);
  // A value inside goes to the field of its own component when both have that name.
  const both = { ...lamp(), id: 'x', fields: [{ id: 'control', value: 'L:OUTER' }], parts: [inside(defaults.find((x) => x.id === 'lit-button'))] };
  assert.ok(!JSON.stringify(C.resolve(both)).includes('OUTER'));
});

test('a component inside a component looks exactly as it does alone, at any size', async () => {
  const { createCanvas } = await import('@napi-rs/canvas');
  const V = { get: (f) => (/percent|psi|degrees|gallons/.test(f) ? 40 : 1) };
  // Words by their place and size: the canvas rounds letters to pixels in its own way.
  const picture = (def) => {
    const cv = createCanvas(300, 300), c = cv.getContext('2d'), words = [];
    c.fillText = (s) => { const { a, b, e, f } = c.getTransform(); words.push(`${s} ${[e, f, parseFloat(/([\d.e-]+)px/.exec(c.font)[1]) * Math.hypot(a, b)].map((v) => v.toFixed(1))}`); };
    C.draw(c, 300, 300, def, V);
    return { words, pixels: c.getImageData(0, 0, 300, 300).data };
  };
  for (const c of [...defaults, whole({ type: 'text', x: 0, y: 0, w: 200, h: 90, text: 'AB' }, { type: 'arc', x: 0, y: 100, w: 90, h: 90 }, { type: 'scale', x: 100, y: 100, w: 90, h: 90 }, { type: 'rect', x: 20, y: 20, w: 20, h: 20, stroke: '#fff', bind: { x: { v: '3' } } }, { type: 'tape', x: 5, y: 95, w: 40, h: 100, value: '3' })]) {
    const { words, pixels: alone } = picture(C.resolve(c)), { words: words2, pixels: within } = picture(C.resolve(whole(inside(c, { w: 200, h: 200 }))));
    assert.deepEqual(words2, words, c.id);
    let other = 0; // (a few at an edge are rounded another way)
    for (let i = 0; i < alone.length; i++) if (Math.abs(alone[i] - within[i]) > 40) other++;
    assert.ok(other < 30, `${c.id}: ${other} pixels differ`);
  }
});

test('the longest value people can write still works inside a ready-made part', () => {
  const value = `[L:A]${' + 1'.repeat(98)}`;
  for (const p of kitParts.filter((k) => 'value' in k)) assert.deepEqual(problems(whole({ ...p, value, bind: { show: { v: value } } })), [], p.kit);
  for (const f of C.formulas(C.resolve(whole({ type: 'kit', kit: 'toggle', value })))) compile(f);
});

test('what the display app draws in its tests is up to date', () => {
  assert.equal(fs.readFileSync(DRAWN, 'utf8').replaceAll('\r\n', '\n'), drawn(), 'run: node test/component-drawn.mjs');
});

test('drawing: whatever the values are, it ends and does not fail; old values say so', () => {
  const said = [], c = new Proxy({}, { get: (o, k) => (k in o ? o[k] : k === 'measureText' ? () => ({ width: 10 }) : /^create/.test(String(k)) ? () => ({ addColorStop() {} }) : (...a) => { if (k === 'fillText') said.push(a[0]); }), set: (o, k, v) => { o[k] = v; return true; } });
  const all = [...defaults.map((x) => C.resolve(whole(inside(x, { w: 37 })))), ...Object.values(JSON.parse(fs.readFileSync(DRAWN, 'utf8'))), ...kitParts.map((p) => C.resolve(whole(p)))];
  for (const v of [0, 1, -1, 0.5, 1e300, -1e300, 1e17]) for (const def of all) C.draw(c, 100, 100, def, { get: () => v });
  assert.ok(!said.includes('NO DATA'));
  C.draw(c, 100, 100, C.resolve(whole({ type: 'kit', kit: 'number', value: '{ias}' })), { get: () => 0, live: false });
  assert.equal(said.at(-1), 'NO DATA');
  C.draw(c, 100, 100, C.resolve(whole({ type: 'kit', kit: 'label', text: 'FUEL' })), { get: () => 0, live: false });
  assert.equal(said.at(-1), 'FUEL', 'words alone are never old');
  C.draw(c, 100, 100, C.resolve(whole({ type: 'text', text: 'is {}', value: '1', names: [[1, "$& $' OK"]] })), { get: () => 1 });
  assert.equal(said.at(-1), "is $& $' OK");
});

test('a layout has one plate for all its components', (t) => {
  const dir = scratch(t), layouts = new LayoutStore(dir), store = new ComponentStore(dir);
  const l = { id: 'p', name: 'P', width: 500, height: 500, gauges: [{ id: 'a', type: 'component', x: 0, y: 0, w: 100, h: 150, options: { component: 'toggle-switch' } }] };
  const plate = (x) => store.expand([layouts.validate(x)])[0].gauges[0].options.def.parts[0].fill;
  assert.equal(plate(l), KIT.COLORS.plate);
  assert.equal(plate({ ...l, theme: 'blue' }), KIT.THEMES.blue.colors.plate);
  assert.equal(layouts.validate({ ...l, theme: 'graphite' }).theme, undefined, 'the usual one is not written down');
  assert.equal(layouts.validate({ ...l, theme: 'constructor' }).theme, undefined);
});

test('a component with a plate of its own keeps it, whatever the layout has; an unknown one is left out', (t) => {
  const plate = (theme) => validate({ id: 'p', width: 100, height: 100, parts: [{ type: 'kit', kit: 'plate', x: 0, y: 0, w: 100, h: 100 }], ...(theme === undefined ? {} : { theme }) });
  const color = (c, layout) => C.resolve(c, {}, layout).parts[0].fill;
  assert.equal(color(plate('grey'), 'black'), KIT.THEMES.grey.colors.plate);
  assert.equal(color(plate('grey')), KIT.THEMES.grey.colors.plate);
  assert.equal(color(plate(), 'black'), KIT.THEMES.black.colors.plate);
  for (const bad of ['pink', '', 7, null, 'constructor', '__proto__']) assert.ok(!('theme' in plate(bad)), String(bad));
  const s = new ComponentStore(scratch(t));
  s.save(plate('grey'));
  assert.equal(s.expand([{ theme: 'black', gauges: [{ type: 'component', options: { component: 'p' } }] }])[0].gauges[0].options.def.parts[0].fill, KIT.THEMES.grey.colors.plate, 'and so on screens');
});

test('a selector with any number of positions: nothing lost by the check, the knob and the taps at the same names', () => {
  for (let n = 2; n <= KIT.MOST; n++) {
    const made = KIT.selector({ label: 'X', control: 'B:SWITCH', positions: Array.from({ length: n }, (_x, i) => ({ name: `P${i}`, value: i * 10 })) }), c = validate({ id: 's', name: 's', ...made });
    // The editor tells by this that its positions can still be a list.
    assert.deepEqual(c.parts, made.parts, `${n} positions`);
    assert.deepEqual(c.areas, made.areas);
    assert.deepEqual(problems(c), []);
    const def = C.resolve(c), [area] = def.areas, names = def.parts.filter((p) => /^P\d+$/.test(p.text));
    assert.deepEqual(names.map((p) => p.text), area.positions.map((_p, i) => `P${i}`));
    names.forEach((p, i) => {
      assert.ok(p.x >= 0 && p.y >= 24 && p.x + p.w <= c.width && p.y + p.h <= c.height, `${n}: ${p.text} lies on it`);
      assert.ok(!names.some((q, j) => j !== i && q.x < p.x + p.w - 0.5 && q.x + q.w > p.x + 0.5 && q.y < p.y + p.h - 0.5 && q.y + q.h > p.y + 0.5), `${n}: ${p.text} is not under another`);
      const at = area.positions[i];
      assert.deepEqual([at.value, at.events], [i * 10, [`B:SWITCH:${i * 10}`]]);
      assert.equal(C.choose(area, (i + 1) % n, p.x + p.w / 2, p.y + p.h / 2), i, 'a tap on the name takes that position');
    });
  }
  const it = defaults.find((c) => c.id === 'selector');
  assert.deepEqual(it, validate({ id: 'selector', name: it.name, group: it.group, ...KIT.selector({ label: 'FUEL', control: 'B:FUEL_SELECTOR_1', positions: [['LEFT', 0], ['BOTH', 1], ['RIGHT', 2]].map(([name, value]) => ({ name, value })) }) }), 'the one that comes with CockpitCast is made with it');
});

test('a position taken from a selector: what a layout says for the others still goes to them', (t) => {
  const dir = scratch(t), layouts = new LayoutStore(dir), store = new ComponentStore(dir), all = [['OFF', 0], ['R', 1], ['L', 2], ['BOTH', 3]].map(([name, value], i) => ({ n: i + 1, name, value }));
  const mag = (positions) => ({ id: 'mag', name: 'Mag', ...KIT.selector({ label: 'MAG', control: 'B:MAG', positions }) });
  store.save(mag(all));
  // On this layout the aircraft has other numbers.
  layouts.save({ id: 'l', name: 'L', width: 500, height: 500, gauges: [{ id: 'a', type: 'component', x: 0, y: 0, w: 100, h: 100, options: { component: 'mag', values: { v1: '10', v2: '11', v3: '12', v4: '13' } } }] });
  const sends = () => store.expand(layouts.list().filter((l) => l.id === 'l'))[0].gauges[0].options.def.areas[0].positions.map((p) => `${p.name} ${p.events[0]}`);
  assert.deepEqual(sends(), ['OFF B:MAG:10', 'R B:MAG:11', 'L B:MAG:12', 'BOTH B:MAG:13']);
  store.save(mag(all.filter((p) => p.name !== 'R')));
  assert.deepEqual(sends(), ['OFF B:MAG:10', 'L B:MAG:12', 'BOTH B:MAG:13']);
  assert.deepEqual(store.get('mag').fields.map((f) => [f.id, f.name]).slice(2, 6), [['n1', 'Position 1: name'], ['v1', 'Position 1: value'], ['n3', 'Position 2: name'], ['v3', 'Position 2: value']]);
});

test('a shape without corners and an area without positions get empty lists: the builder and the screens count on them', () => {
  const c = validate({ id: 'odd', name: 'odd', parts: [{ type: 'path', fill: '#ffffff' }], areas: [{ type: 'choose', value: '[L:X]' }] });
  assert.deepEqual([c.parts[0].points, c.areas[0].positions], [[], []]);
  assert.doesNotThrow(() => C.resolve(c));
});

test('a layout keeps which component and its field values; screens get the component itself with it', (t) => {
  const dir = scratch(t), layouts = new LayoutStore(dir), store = new ComponentStore(dir);
  store.save(lamp());
  const item = (options) => ({ id: 'p', name: 'P', width: 500, height: 500, gauges: [{ id: 'a', type: 'component', x: 0, y: 0, w: 100, h: 50, options }] });
  layouts.save(item({ component: 'lamp', values: { label: 'STROBE', 'B AD': 1 }, def: { parts: [] } }));
  const saved = layouts.list().find((l) => l.id === 'p');
  assert.deepEqual(saved.gauges[0].options, { component: 'lamp', values: { label: 'STROBE' } });
  const sent = store.expand([saved]);
  assert.equal(sent[0].gauges[0].options.def.parts[1].text, 'STROBE LT');
  assert.equal(saved.gauges[0].options.def, undefined, 'the saved one stays as it is');
  store.delete('lamp');
  assert.equal(store.expand([saved])[0].gauges[0].options.def, null, 'gone: screens say so');
  assert.throws(() => layouts.save(item({})), /which component/);
  assert.deepEqual(new ComponentStore(dir).list(), store.list(), 'kept on disk');
});

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
// A frame: 200 x 100 with a display at (20, 10), 100 x 80.
const framed = (more = {}) => whole({ type: 'rect', x: 0, y: 0, w: 200, h: 100 }, { type: 'display', x: 20, y: 10, w: 100, h: 80, display: 'pfd', ...more });
const shownOn = (t, component, item = {}, times = 1) => {
  const dir = scratch(t), layouts = new LayoutStore(path.join(dir, 'l.json')), store = new ComponentStore(path.join(dir, 'c.json'), layouts);
  store.save({ ...component, id: 'fr' });
  const gauges = Array.from({ length: times }, (_v, i) => ({ id: `i${i}`, type: 'component', x: 50, y: 40, w: component.width, h: component.height, options: { component: 'fr', values: {} }, ...item }));
  return { layouts, sent: store.expand([layouts.validate({ id: 'l', name: 'L', width: 1000, height: 800, gauges })])[0] };
};
const glass = (l) => l.gauges.filter((g) => g.type === 'glass');

test('a display in a component: screens get it as a glass item of the layout, where it is on the component', (t) => {
  const c = { ...framed(), width: 200, height: 100 };
  const { sent } = shownOn(t, c);
  assert.deepEqual(sent.gauges.map((g) => g.type), ['component', 'glass'], 'over the component');
  assert.deepEqual(sent.gauges[1], { id: 'i0/display1', type: 'glass', x: 70, y: 50, w: 100, h: 80, options: { display: 'pfd', fit: 'contain' }, of: 'i0' });
  const { def } = sent.gauges[0].options;
  assert.deepEqual(def.parts.map((p) => p.type), ['rect'], 'screens know no display part');
  assert.equal(def.displays, undefined);
  // Larger, and in a box of another shape: in the middle of it, like the drawing.
  assert.deepEqual([shownOn(t, c, { w: 400, h: 300 }).sent].map((l) => { const g = glass(l)[0]; return [g.x, g.y, g.w, g.h]; }), [[50 + 40, 40 + 50 + 20, 200, 160]]);
});

test('displays in a component: two of them, one inside another component, none chosen, no size, one that is a setting', (t) => {
  const c = { ...framed(), width: 200, height: 100 }, two = (more) => ({ ...c, parts: [...c.parts, { type: 'display', x: 130, y: 10, w: 60, h: 80, display: 'mfd', fit: 'fill', ...more }] });
  assert.deepEqual(glass(shownOn(t, two()).sent).map((g) => [g.id, g.options.display, g.options.fit]), [['i0/display1', 'pfd', 'contain'], ['i0/display2', 'mfd', 'fill']]);
  assert.deepEqual(glass(shownOn(t, two({ display: '' })).sent).map((g) => g.options.display), ['pfd'], 'none chosen: only the frame');
  assert.deepEqual(glass(shownOn(t, two({ w: 0 })).sent).map((g) => g.options.display), ['pfd']);
  const outer = { ...whole(inside(c, { x: 100, y: 0, w: 100, h: 50, fields: [{ id: 'd', kind: 'display', value: '$screen' }], parts: [{ ...c.parts[1], display: '$d' }] })), width: 200, height: 100, fields: [{ id: 'screen', kind: 'display', value: 'mfd' }] };
  const [g] = glass(shownOn(t, outer).sent);
  assert.deepEqual([g.x, g.y, g.w, g.h, g.options.display], [50 + 110, 45, 50, 40, 'mfd'], 'half as large, with the setting of the component around it');
  assert.equal(glass(shownOn(t, outer, { options: { component: 'fr', values: { screen: 'pfd' } } }).sent)[0].options.display, 'pfd');
  // Partly beside the component: only what is on it, or it would cover what is beside it on the layout.
  assert.deepEqual(glass(shownOn(t, two({ x: 150, w: 100 })).sent).slice(1).map((d) => [d.x, d.w]), [[200, 50]]);
  assert.deepEqual(glass(shownOn(t, two({ x: 300 })).sent).map((d) => d.options.display), ['pfd'], 'wholly beside it');
  // It is no drawing: nothing turns, fades or moves it.
  const plain = validate({ id: 'x', width: 10, height: 10, parts: [{ type: 'display', display: 'pfd', rotate: 5, opacity: 0.5, bind: { x: { v: '1' } } }] }).parts[0];
  assert.deepEqual(plain, { type: 'display', x: 0, y: 0, w: 10, h: 10, display: 'pfd' });
  assert.ok(glass(shownOn(t, two(), {}, 40).sent).length <= 32, 'not endlessly many');
});

test('the displays of a component are never saved as items of the layout: an editor that sends them back does no harm', (t) => {
  const { layouts, sent } = shownOn(t, { ...framed(), width: 200, height: 100 }, {}, 128);
  assert.ok(sent.gauges.length > 128);
  assert.deepEqual(layouts.validate(sent).gauges.map((g) => g.type), Array(128).fill('component'));
  assert.throws(() => layouts.validate({ ...sent, gauges: [...sent.gauges, { id: 'one', type: 'label', x: 0, y: 0, w: 10, h: 10 }] }), /at most 128/);
  assert.throws(() => layouts.validate({ ...sent, gauges: [null] }));
});

test('a frame: its keys go to the unit whose display was chosen', () => {
  const f = (o) => Object.entries(o).map(([id, value]) => ({ id, value, kind: { unit: 'number', keys: 'text' }[id] ?? 'display' }));
  assert.deepEqual(C.unitOf(f({ display: 'a-1', unit: '1', keys: 'AS430' }), 'wt-gns430-2'), { unit: '2', keys: 'AS430_2' });
  assert.deepEqual(C.unitOf(f({ unit: '2', keys: 'AS430_2' }), 'wt-gns430-1'), { unit: '1', keys: 'AS430' });
  assert.deepEqual(C.unitOf(f({ unit: '2', keys: 'AS430_2' }), 'wt-gns430-3'), { unit: '3', keys: 'AS430_3' });
  assert.deepEqual(C.unitOf(f({ keys: 'GTN750' }), 'gtn750-int-element'), { keys: 'GTN750' });
  assert.deepEqual(C.unitOf(f({ unit: '2' }), undefined), { unit: '1' }, 'none chosen');
  assert.deepEqual(C.unitOf(f({ label: 'A' }), 'x-2'), {}, 'a component without them');
  assert.deepEqual(C.unitOf([{ id: 'unit', kind: 'text', value: '°C' }, { id: 'keys', kind: 'control', value: 'L:KEYS_1' }], 'x-2'), {}, 'settings of one\'s own with those names');
});

test('a group taken apart: everything where it was; what is a setting of the component stays one, the rest is what it is now', () => {
  const g = inside(lamp({ fields: [{ id: 'unit', kind: 'number', value: '$unit' }, { id: 'label', value: 'NAV' }], parts: [{ type: 'text', x: 5, y: 5, w: 90, h: 40, text: '$label $unit' }, { type: 'rect', x: '$unit', y: 0, w: 10, h: 10 }, inside(lamp({ fields: [{ id: 'label', value: '$unit' }] }))], areas: [{ type: 'press', x: 0, y: 0, w: 100, h: 50, events: ['L:${label}${unit}_A:!'] }] }), { x: 50, y: 20, w: 200, h: 100 });
  const c = { ...whole(g), fields: [{ id: 'unit', kind: 'number', value: '2' }] }, { parts, areas } = C.apart(c, 0), after = { ...c, parts, areas };
  assert.deepEqual(areas.map((a) => [a.x, a.y, a.w, a.h, a.events[0]]), [[50, 20, 200, 100, 'L:NAV${unit}_A:!']]);
  assert.equal(parts[0].text, 'NAV ${unit}');
  assert.equal(parts[1].x, 50 + 2 * 2, 'a place is what it is now');
  // On a layout it is as before, for each unit.
  for (const values of [{}, { unit: '1' }]) assert.deepEqual(C.resolve(validate(after), values).areas.at(-1), C.resolve(validate(c), values).areas.at(-1));
  assert.deepEqual(C.resolve(validate(after)), C.resolve(validate(c)));
});

test('the frames that come with CockpitCast: one display each, every key on the frame and beside the display, no name twice', () => {
  const frames = defaults.filter((c) => c.group === 'Display frames');
  assert.ok(frames.length >= 28);
  for (const c of frames) {
    const d = C.resolve(c), [s] = d.displays;
    assert.equal(d.displays.length, 1, c.id);
    assert.ok(s.x >= 0 && s.y >= 0 && s.x + s.w <= c.width && s.y + s.h <= c.height, c.id);
    const apart = (a, b) => a.x + a.w <= b.x + 0.2 || b.x + b.w <= a.x + 0.2 || a.y + a.h <= b.y + 0.2 || b.y + b.h <= a.y + 0.2;
    const events = [];
    d.areas.forEach((a, i) => {
      assert.ok(apart(a, s), `${c.id}: ${a.name} lies on the display`);
      for (const b of d.areas.slice(i + 1)) assert.ok(apart(a, b), `${c.id}: ${a.name} and ${b.name} lie on each other`);
      events.push(...['events', 'inc', 'dec', 'incInner', 'decInner', 'push'].flatMap((k) => a[k] ?? []));
    });
    assert.equal(new Set(events).size, events.length, `${c.id}: two keys send the same`);
    assert.ok(!JSON.stringify(d.areas).includes('$'), `${c.id}: a setting that is not filled in`);
    // Taken apart, to give the keys other events, it can still be saved, and is the same.
    let loose = c;
    for (let i; (i = loose.parts.findIndex((p) => p.type === 'group')) >= 0;) { const { parts, areas } = C.apart(loose, i); loose = { ...loose, parts: loose.parts.toSpliced(i, 1, ...parts), areas: [...loose.areas, ...areas] }; }
    const sorted = (x) => x.areas.map((a) => JSON.stringify(a)).sort();
    assert.deepEqual(sorted(C.resolve(validate(loose))), sorted(d), c.id);
    // For the second unit, every key says so.
    if (!c.fields.some((f) => f.id === 'unit')) continue;
    assert.deepEqual(sorted(C.resolve(loose, { unit: '2' })), sorted(C.resolve(c, { unit: '2' })), `${c.id}: taken apart, for the second unit`);
    const eventsOf = (x) => x.areas.flatMap((a) => ['events', 'inc', 'dec', 'incInner', 'decInner', 'push'].flatMap((k) => a[k] ?? []));
    const first = eventsOf(d), display = c.fields.find((f) => f.id === 'display').value.replace(/-\d$/, '');
    eventsOf(C.resolve(c, C.unitOf(c.fields, `${display}-2`))).forEach((e, i) => assert.notEqual(e, first[i], `${c.id}: ${e} goes to the first unit`));
  }
  // The number of a 787 display is not that of a keypad: the lower one (3) takes the left keypad, or the right one.
  const b787 = frames.find((c) => c.id === 'frame-787-lower'), keys = (values) => C.resolve(b787, values).areas.map((a) => a.events[0]);
  assert.deepEqual(C.unitOf(b787.fields, 'wtb78x-mfd-3'), {});
  assert.ok(keys({}).every((e) => e.startsWith('AS01B_FMC_1_BTN_')) && keys({ keypad: '2' }).every((e) => e.startsWith('AS01B_FMC_2_BTN_')));
});

test('the frames press what the sim listens for: the names of the keys, by the pattern of each unit', () => {
  // By frame: the names its events may have. K: and CC: are those of the sim and of the hook.
  const KNOB = '(Large|Small)_(INC|DEC)', CDU = '([A-Z0-9]|[LR][1-6]|EXEC|SP|CLR|DIV|DOT|PLUSMINUS|PREVPAGE|NEXTPAGE';
  const NAMES = {
    'frame-gns': /^AS[45]30_((CDI|OBS|MSG|FPL|VNAV|PROC|MENU|CLR|ENT|DirectTo|COMSWAP|NAVSWAP)_Push|RNG_(Zoom|Dezoom)|(Left|Right)(Large|Small)Knob_(Left|Right|Push))$/,
    'frame-gtn': /^GTN[67]50_(HomePush|DirectToPush|Knob(Large|Small)(Inc|Dec)|KnobPush|Vol(Inc|Dec|Push))$/, 'frame-g3x': /^AS3X_Touch_1_((NRST|DirectTo|Menu|Back)_Push|Knob_(Outer|Inner)_[LR]_(INC|DEC)|Knob_Inner_[LR]_PUSH)$/, 'frame-g3000': /^AS3000_(PFD_1|MFD)_SOFTKEYS_\d+$/, 'frame-gtc-wide': /^AS3000_TSC_Horizontal_1_(TopKnob_(Large|Small)_(INC|DEC)|TopKnob_Push|SoftKey_[123]|BottomKnob_Small_(INC|DEC)|BottomKnob_Push)$/, 'frame-gtc-tall': /^AS3000_TSC_Vertical_1_(RightKnob_(Large|Small)_(INC|DEC)|RightKnob_Push|(MiddleKnob|Joystick)_(INC|DEC|Push))$/,
    'frame-kx155a': new RegExp(`^RADIO1_(COM|NAV)_(Swap_Fast|Knob_(${KNOB}|Small_PUSH))$`), 'frame-kr87': /^adf_(AntAdf|bfo|frqTransfert|FltEt|SetRst)$/, 'frame-kt76c': /^Transponder([0-7]|VFR|CLR|OFF|STBY|TST|ON|ALT)$/, 'frame-kap140': /^KAP140_(Push_(AP|HDG|NAV|APR|REV|ALT|UP|DN|ARM|BARO)|Knob_(Outer|Inner)_(INC|DEC))$/,
    'frame-mcdu-2020': new RegExp(`^A320_Neo_CDU_1_BTN_${CDU}|DIR|PROG|PERF|INIT|DATA|FPLN|NAVRAD|FUEL|SEC|ATC|MENU|AIRPORT|UP|DOWN|OVFY)$`),
    'frame-mcdu': /^L:INI_MCDU1_([A-Z0-9]|LSK[1-6][LR]|DIR|PROG|PERF|INIT|DATA|FPLAN|RADNAV|FUEL|SEC|ATC|MENU|AIRPORT|PREV|NEXT|UARROW|DOWN|SLASH|SPACE|OVERFLY|CLR|DECIMAL|PLUS):1$/,
    'frame-cdu-737': new RegExp(`^AS05B_FMC_1_BTN_${CDU}|INIT|RTE|DEPARR|ATC|VNAV|FIX|LEGS|HOLD|FMCCOM|PROG|MENU|N1LIMIT|DEL)$`), 'frame-cdu-747': new RegExp(`^B747_8_FMC_1_BTN_${CDU}|INIT|RTE|DEPARR|ATC|VNAV|FIX|LEGS|HOLD|FMCCOMM|PROG|MENU|NAVRAD|DEL)$`),
    'frame-787': new RegExp(`^AS01B_FMC_1_BTN_${CDU}|SYS|CDU|INFO|CHKL|COMM|ENTER|DEL)$`), 'frame-cdu-proline': new RegExp(`^CJ4_FMC_1_BTN_${CDU}|MSG|DIR|IDX|TUN|FPLN|LEGS|DEPARR|PERF|DSPL_MENU|MFD_ADV|MFD_DATA)$`),
  };
  // The G1000: the list the editor's button has, taken from the sim's files.
  const window = {};
  new Function('window', fs.readFileSync(new URL('../public/events.js', import.meta.url), 'utf8'))(window);
  const g1000 = new Set(Object.values(window.COCKPIT_EVENTS).flat());
  NAMES['frame-g1000'] = { test: (e) => g1000.has(e) };
  for (const c of defaults.filter((x) => x.group === 'Display frames')) {
    const names = NAMES[Object.keys(NAMES).filter((k) => c.id.startsWith(k)).sort((a, b) => b.length - a.length)[0]];
    for (const a of C.resolve(c).areas) for (const e of ['events', 'inc', 'dec', 'incInner', 'decInner', 'push'].flatMap((k) => a[k] ?? [])) if (!/^(K|CC):/.test(e)) assert.ok(names.test(e), `${c.id}: ${a.name} sends ${e}`);
  }
});

test('pictures: PNG, JPEG or WebP by their content, one file for the same picture, no other names', (t) => {
  const store = new ComponentStore(scratch(t));
  const name = store.addAsset(PNG);
  assert.match(name, /^[0-9a-f]{40}\.png$/);
  assert.equal(store.addAsset(PNG), name);
  assert.throws(() => store.addAsset(Buffer.from('<svg onload="x">')), /only PNG/);
  assert.throws(() => store.addAsset(Buffer.alloc(5 * 1024 * 1024)), /4 MB/);
  assert.equal(store.assetFile('../layouts.json'), null);
  assert.deepEqual(fs.readFileSync(store.assetFile(name)), PNG);
  fs.writeFileSync(store.assetFile(name), PNG.subarray(0, 20)); // the disk was full
  store.addAsset(PNG);
  assert.deepEqual(fs.readFileSync(store.assetFile(name)), PNG, 'added again: whole again');
});

test('the layouts that came with CockpitCast, given away and taken in again as they are: nothing new', (t) => {
  const dir = scratch(t), layouts = new LayoutStore(dir), components = new ComponentStore(dir);
  assert.equal(components.importFile(JSON.parse(JSON.stringify(components.exportFile({ layouts: layouts.list() }))), layouts).added, 0);
});

test('a field with another short name: layouts and copies made before it still say it for that field', (t) => {
  const dir = scratch(t), layouts = new LayoutStore(dir), store = new ComponentStore(dir), LAYOUT = 'p';
  const field = (id) => ({ ...lamp(), fields: [{ id, name: 'Control', kind: 'control', value: 'L:DEFAULT' }], parts: [], areas: [{ type: 'press', x: 0, y: 0, w: 9, h: 9, events: [`$${id}:!`] }] });
  // As the host does it (clientServer.mjs).
  const save = (c, told) => { const { component, renamed } = store.renames(c, told); store.save(component); layouts.renameFields([{ id: component.id, renamed }]); };
  const put = (values) => layouts.save(store.named(layouts.validate({ id: LAYOUT, name: 'P', width: 500, height: 500, gauges: [{ id: 'a', type: 'component', x: 0, y: 0, w: 90, h: 90, options: { component: 'lamp', values } }] })));
  const presses = () => store.expand(layouts.list()).find((l) => l.id === LAYOUT).gauges[0].options.def.areas[0].events[0];
  save(field('ctl'));
  put({ ctl: 'L:MINE' });
  save(field('taxi'), { ctl: 'taxi' });
  assert.equal(presses(), 'L:MINE:!');
  put({ ctl: 'L:DRAFT' }); // a layout that was open since before
  assert.equal(presses(), 'L:DRAFT:!');
  save(field('third'), { taxi: 'third' });
  put({ ctl: 'L:OLDER' });
  assert.equal(presses(), 'L:OLDER:!', 'two names ago');
  put({ ctl: 'L:OLD', third: 'L:NOW' });
  assert.equal(presses(), 'L:NOW:!');
  save(field('taxi')); // another window had it open since before the last change
  assert.equal(presses(), 'L:NOW:!');
  assert.deepEqual(layouts.list().find((l) => l.id === LAYOUT).gauges[0].options.values.taxi, 'L:NOW');
  save({ ...field('taxi'), fields: [...field('taxi').fields, { id: 'ctl', kind: 'text', value: '' }] }); // the name means something else now
  put({ ctl: 'words' });
  assert.equal(presses(), 'L:DEFAULT:!');
  // The name of before is used for another field, which then goes: what a layout said for that one is for nobody.
  const f = (id, value) => ({ id, name: id, kind: 'control', value }), two = (fields, main) => ({ ...field(main), fields });
  save(two([f('old1', 'L:OWN')], 'old1'));
  save(two([f('power', 'L:OWN')], 'power'), { old1: 'power' });
  save(two([f('power', 'L:OWN'), f('old1', 'L:X')], 'power'));
  put({ old1: 'L:HORN' });
  save(two([f('power', 'L:OWN')], 'power'));
  assert.equal(presses(), 'L:OWN:!');
  assert.deepEqual(validate({ ...lamp(), fields: [{ id: 'a', former: ['ok', 'Not ok', 3, null] }] }).fields[0].former, ['ok']);
});

test('files: a layout goes to another PC with its components and pictures, and replaces nothing there', (t) => {
  const from = scratch(t), a = { layouts: new LayoutStore(from), components: new ComponentStore(from) };
  const asset = a.components.addAsset(PNG);
  a.components.save(lamp({ parts: [{ type: 'image', x: 0, y: 0, w: 10, h: 10, asset }] }));
  a.layouts.save({ id: 'p', name: 'P', width: 500, height: 500, gauges: [{ id: 'a', type: 'component', x: 0, y: 0, w: 100, h: 50, options: { component: 'lamp' } }] });
  const file = JSON.parse(JSON.stringify(a.components.exportFile({ layouts: a.layouts.list().filter((l) => l.id === 'p') })));
  const to = scratch(t), b = { layouts: new LayoutStore(to), components: new ComponentStore(to) };
  b.components.save(lamp()); // another "lamp"
  assert.deepEqual(b.components.importFile(file, b.layouts), { components: ['lamp-2'], layouts: ['p'], added: 2, missing: 0 });
  assert.equal(b.components.get('lamp-2').name, `${b.components.get('lamp').name} (2)`, 'two cards with one name would be hard to tell apart');
  assert.equal(b.layouts.list().find((l) => l.id === 'p').gauges[0].options.component, 'lamp-2');
  assert.equal(b.components.get('lamp').parts.length, 2, 'the one that was there stays');
  assert.deepEqual(fs.readFileSync(b.components.assetFile(asset)), PNG);
  assert.deepEqual(b.components.importFile(file, b.layouts).components, ['lamp-3']);
  assert.deepEqual(a.components.importFile(file, a.layouts), { components: ['lamp'], layouts: ['p'], added: 0, missing: 0 }, 'the same thing again: nothing new');
  // A picture that is not what its name says: nothing of the file is kept, not even its other picture.
  const other = Buffer.concat([PNG, Buffer.from('x')]), second = a.components.addAsset(other);
  a.components.save({ ...lamp({ parts: [asset, second].map((x) => ({ type: 'image', x: 0, y: 0, w: 10, h: 10, asset: x })) }), id: 'two' });
  const two = a.components.exportFile({ components: ['two'] }), empty = new ComponentStore(scratch(t));
  assert.throws(() => empty.importFile({ ...two, assets: { ...two.assets, [second]: PNG.toString('base64') } }, b.layouts), /damaged/);
  assert.throws(() => empty.importFile({ ...two, assets: { ...two.assets, [second]: '' } }, b.layouts), /only PNG/);
  assert.ok(!fs.existsSync(empty.assetFile(asset)) && !empty.get('two'));
  assert.equal(empty.importFile({ ...two, assets: { [asset]: two.assets[asset] } }, b.layouts).missing, 1, 'one that is not in it is told');
  // However many come, everybody is told once.
  let told = 0;
  empty.on('change', () => told++);
  assert.equal(new Set(empty.importFile({ cockpitcast: 1, components: Array.from({ length: 30 }, () => ({ ...lamp(), id: 'same' })) }, b.layouts).components).size, 30);
  assert.equal(told, 1);
  for (const bad of [null, {}, { cockpitcast: 1 }, { cockpitcast: 1, components: [{ id: 'x', parts: [{ type: 'script' }] }] }]) assert.throws(() => b.components.importFile(bad, b.layouts));
});
