// Arranging items in the layout editor (public/arrange.js): groups, order, aligning, dividing the layout, guides, paste.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../public/arrange.js';

const A = globalThis.CockpitArrange;
const LAYOUT = { id: 'panel', width: 1920, height: 720 };
const item = (id, x = 0, y = 0, w = 100, h = 100, more = {}) => ({ id, type: 'dial', x, y, w, h, options: {}, ...more });
const ids = (list) => list.map((g) => g.id).join(' ');
const box = ({ x, y, w, h }) => [x, y, w, h];
const by = (list, id) => list.find((g) => g.id === id);

test('the bar between two lists follows the mouse, and no list gets too small to use', () => {
  assert.equal(A.share(300, 300, 0, 90), 0.5);
  assert.equal(A.share(300, 300, 60, 90), 0.6);
  assert.equal(A.share(360, 240, -60, 90), 0.5, 'and back');
  assert.equal(A.share(300, 300, 1000, 90), 0.85);
  assert.equal(A.share(300, 300, -1000, 90), 0.15);
});

test('the list calls a component by the name it has on the layout, then by what it is', () => {
  const toggle = { name: 'Switch', fields: [{ id: 'label', name: 'Name', kind: 'text', value: 'SWITCH' }, { id: 'control', name: 'Control', kind: 'control', value: '' }] };
  assert.equal(A.called(toggle, { label: 'BATTERY' }), 'BATTERY \u00b7 Switch');
  assert.equal(A.called(toggle, { label: 'FUEL\n  PUMP' }), 'FUEL PUMP \u00b7 Switch', 'on one line');
  assert.equal(A.called(toggle, {}), 'SWITCH \u00b7 Switch', 'not filled in: what stands on it');
  assert.equal(A.called(toggle, { label: ' ' }), 'Switch');
  assert.equal(A.called({ name: 'Flap lever', fields: [] }, {}), 'Flap lever');
  assert.equal(A.called({ name: 'G430', fields: [{ id: 'keys', name: 'Its keys start with', kind: 'text', value: 'AS430' }] }, {}), 'G430', 'a text that is not a name');
  const last = [{ id: 'what', name: 'What it works', kind: 'control', value: '' }, { id: 'label', name: 'Words', kind: 'text', value: 'PUMP' }];
  assert.equal(A.called({ name: 'My switch', fields: last }, {}), 'PUMP \u00b7 My switch', 'the field that follows what it works, wherever it stands');
  assert.equal(A.called({ name: 'Radio', fields: [{ id: 'nr', name: 'Name', kind: 'number', value: 1 }] }, {}), 'Radio');
});

test('a click on one item of a group takes all of it, and nothing else', () => {
  const list = [item('a', 0, 0, 10, 10, { group: 'Engine' }), item('b'), item('c', 0, 0, 10, 10, { group: 'Engine' }), item('d', 0, 0, 10, 10, { group: 'Radios' })];
  assert.deepEqual(A.whole(list, ['a']), ['a', 'c']);
  assert.deepEqual(A.whole(list, ['b']), ['b']);
  assert.deepEqual(A.whole(list, ['b', 'd', 'c']), ['a', 'b', 'c', 'd']);
  assert.deepEqual(A.whole(list, ['gone']), []);
});

test('a group is drawn in one piece, where the item on top of it was', () => {
  const list = [item('plate'), item('a'), item('between'), item('b'), item('top')];
  const grouped = A.group(list, ['a', 'b']);
  assert.equal(ids(grouped), 'plate between a b top');
  assert.deepEqual(grouped.map((g) => g.group), [undefined, undefined, 'Group 1', 'Group 1', undefined]);
  assert.equal(list[1].group, undefined, 'the items it was made from stay as they were');
  // Another one gets a name of its own; two groups made into one get one name.
  const two = A.group(grouped, ['plate', 'top']);
  assert.deepEqual([...A.groupNames(two)].sort(), ['Group 1', 'Group 2']);
  assert.deepEqual([...A.groupNames(A.group(two, ids(two).split(' ')))], ['Group 1']);
  const loose = A.ungroup(grouped, ['a', 'b']);
  assert.ok(loose.every((g) => !('group' in g)));
});

test('to the front, to the back, one step: groups move as one, and nothing gets between their items', () => {
  const list = [item('a'), item('g1', 0, 0, 10, 10, { group: 'G' }), item('g2', 0, 0, 10, 10, { group: 'G' }), item('b'), item('c')];
  assert.equal(ids(A.order(list, ['a'], 'front')), 'g1 g2 b c a');
  assert.equal(ids(A.order(list, ['c'], 'back')), 'c a g1 g2 b');
  assert.equal(ids(A.order(list, ['a'], 'forward')), 'g1 g2 a b c', 'over the whole group');
  assert.equal(ids(A.order(list, ['b'], 'backward')), 'a b g1 g2 c');
  assert.equal(ids(A.order(list, ['g1', 'g2'], 'forward')), 'a b g1 g2 c');
  assert.equal(ids(A.order(list, ['a', 'b'], 'forward')), 'g1 g2 a c b');
  // At the end already: nothing changes, also for several that stand there together.
  assert.equal(ids(A.order(list, ['c'], 'forward')), ids(list));
  assert.equal(ids(A.order(list, ['b', 'c'], 'forward')), ids(list));
  assert.equal(ids(A.order(list, ['a'], 'backward')), ids(list));
  // Inside a group only its own items change places.
  assert.equal(ids(A.order(list, ['g1'], 'front')), 'a g2 g1 b c');
  assert.equal(ids(A.order(list, ['g2'], 'forward')), ids(list));
  // A file made by hand may have a group in pieces: it is put together.
  assert.equal(ids(A.order([item('x', 0, 0, 10, 10, { group: 'G' }), item('y'), item('z', 0, 0, 10, 10, { group: 'G' })], ['y'], 'front')), 'x z y');
});

test('align: one alone goes to its place on the layout, several line up with each other', () => {
  const one = [item('a', 7, 9, 101, 50)];
  A.align(one, ['a'], 'center', LAYOUT);
  A.align(one, ['a'], 'middle', LAYOUT);
  assert.deepEqual(box(one[0]), [910, 335, 101, 50]);
  A.align(one, ['a'], 'right', LAYOUT);
  A.align(one, ['a'], 'bottom', LAYOUT);
  assert.deepEqual(box(one[0]), [1819, 670, 101, 50]);
  const two = [item('a', 100, 0, 100, 100), item('b', 300, 50, 200, 200), item('other', 5, 5)];
  A.align(two, ['a', 'b'], 'middle', LAYOUT);
  assert.deepEqual([two[0].x, two[0].y, two[1].x, two[1].y], [100, 75, 300, 25]);
  A.align(two, ['a', 'b'], 'left', LAYOUT);
  assert.deepEqual([two[0].x, two[1].x, two[2].x], [100, 100, 5]);
});

test('align: a group is one thing; inside it, its items are', () => {
  const make = () => [item('a', 100, 100, 100, 100, { group: 'G' }), item('b', 300, 200, 100, 100, { group: 'G' })];
  const all = make();
  A.align(all, ['a', 'b'], 'left', LAYOUT);
  assert.deepEqual(all.map((g) => [g.x, g.y]), [[0, 100], [200, 200]]);
  const inside = make();
  A.align(inside, ['a', 'b'], 'left', LAYOUT, true);
  assert.deepEqual(inside.map((g) => [g.x, g.y]), [[100, 100], [100, 200]]);
});

test('distribute: the same gap between all, the outer two stay', () => {
  const list = [item('c', 900, 0, 100), item('a', 0, 0, 100), item('b', 110, 0, 300)];
  A.distribute(list, ['a', 'b', 'c'], 'x');
  assert.deepEqual(['a', 'b', 'c'].map((id) => by(list, id).x), [0, 350, 900]);
  const two = [item('a', 0), item('b', 500)];
  A.distribute(two, ['a', 'b'], 'x');
  assert.deepEqual(two.map((g) => g.x), [0, 500], 'two have only one gap');
});

test('side by side: three displays get a third each, without a gap or an overlap', () => {
  for (const width of [1920, 1000, 1366]) {
    const list = [item('mfd', 900, 0, 400, 300, { type: 'glass' }), item('pfd', 10, 200, 400, 300, { type: 'glass' }), item('fms', 1300, 90, 50, 700, { type: 'glass' })];
    A.split(list, ['mfd', 'pfd', 'fms'], 'columns', { width, height: 720 });
    const [a, b, c] = ['pfd', 'mfd', 'fms'].map((id) => by(list, id)); // from left to right as they stood
    assert.deepEqual([a.x, a.x + a.w, b.x + b.w, c.x + c.w], [0, b.x, c.x, width]);
    assert.ok([a, b, c].every((g) => g.y === 0 && g.h === 720 && Math.abs(g.w - width / 3) <= 1));
  }
  const rows = [item('low', 0, 500, 10, 10, { type: 'glass' }), item('high', 0, 0, 10, 10, { type: 'glass' })];
  A.split(rows, ['low', 'high'], 'rows', LAYOUT);
  assert.deepEqual(rows.map(box), [[0, 360, 1920, 360], [0, 0, 1920, 360]]);
});

test('side by side: a round gauge stays round, and a group keeps its shape', () => {
  const list = [item('g', 0, 0, 200, 200), item('a', 500, 0, 100, 100, { group: 'G' }), item('b', 600, 0, 100, 100, { group: 'G' })];
  A.split(list, ['g', 'a', 'b'], 'columns', LAYOUT);
  assert.deepEqual(box(by(list, 'g')), [120, 0, 720, 720]);
  assert.deepEqual(box(by(list, 'a')), [960, 120, 480, 480]);
  assert.deepEqual(box(by(list, 'b')), [1440, 120, 480, 480]);
});

test('a grid has cells of a sensible shape, and its rows are as the items stood', () => {
  const shape = (n, w, h) => { const c = A.cells(n, 'grid', w, h); return `${new Set(c.map((x) => x.x)).size}x${new Set(c.map((x) => x.y)).size}`; };
  assert.equal(shape(6, 1200, 800), '3x2');
  assert.equal(shape(4, 1920, 720), '2x2', 'no empty cells');
  assert.equal(shape(5, 1200, 800), '3x2');
  assert.equal(shape(4, 1200, 900), '2x2');
  assert.equal(shape(1, 1200, 900), '1x1');
  // Not quite in line, as people put them by hand.
  const list = [item('4', 520, 310), item('1', 0, 12), item('3', 9, 300), item('2', 500, 0)];
  A.split(list, ['1', '2', '3', '4'], 'grid', { width: 1200, height: 900 });
  assert.deepEqual(['1', '2', '3', '4'].map((id) => [by(list, id).x < 600, by(list, id).y < 450]), [[true, true], [false, true], [true, false], [false, false]]);
});

test('columns, rows and grid one after the other: the order stays', () => {
  const list = ['a', 'b', 'c', 'd', 'e', 'f'].map((id, i) => ({ id, type: 'dial', x: (i % 3) * 400, y: Math.floor(i / 3) * 400, w: 400, h: 400 })), ids = list.map((g) => g.id), start = JSON.stringify(list);
  for (const how of ['columns', 'grid', 'rows', 'grid', 'columns', 'rows', 'grid']) A.split(list, ids, how, { width: 1200, height: 800 });
  assert.equal(JSON.stringify(list), start);
});

test('taken out of the middle of a group, an item is drawn after it: the list never says something else than the drawing', () => {
  const list = ['a', 'b', 'c', 'd'].map((id) => ({ id, type: 'dial', x: 0, y: 0, w: 10, h: 10, ...(id === 'd' ? {} : { group: 'G' }) })), out = A.ungroup(list, ['b']);
  assert.deepEqual(out.map((g) => g.id), ['a', 'c', 'b', 'd']);
  assert.deepEqual(A.units(out).flat(), out);
});

test('a typed number: the shape stays, nothing goes out of sight, and no size that the host refuses', () => {
  const at = { x: 100, y: 50, w: 300, h: 150 }, layout = { width: 1200, height: 800 }, typed = (k, text, keep = false, box = at) => Object.values(A.typed(box, k, text, keep, layout)).join();
  assert.equal(typed('x', '250'), '250,50,300,150');
  assert.equal(typed('x', '99999'), '1190,50,300,150');
  assert.equal(typed('y', '-99999'), '100,-140,300,150');
  assert.equal(typed('x', '-99999', false, { ...at, w: 2400 }), '-1200,50,2400,150', 'not farther than the host takes');
  assert.equal(typed('w', '600'), '100,50,600,150');
  assert.equal(typed('w', '600', true), '100,50,600,300');
  assert.equal(typed('h', '5000', true), '100,50,2400,1200');
  assert.equal(typed('h', '5000'), '100,50,300,1600');
  assert.equal(typed('w', '-20', true), '100,50,20,10');
  for (const nothing of ['', 'abc', 'Infinity']) assert.equal(typed('w', nothing, true), '100,50,300,150');
});

test('a typed number for several items: the host takes each of them', () => {
  const layout = { width: 1200, height: 800 };
  const type = (list, ...typed) => { for (const [k, text, keep = false] of typed) { const b = A.bounds(list); A.fit(list, b, A.typed(b, k, text, keep, layout, list)); } return list; };
  const pair = () => [item('a', 0, 0, 200, 200), item('b', 300, 300, 200, 200)];
  for (const steps of [[['w', '2400'], ['x', '1190']], [['x', '1190'], ['w', '2400']], [['h', '1600'], ['y', '9999']], [['y', '790'], ['h', '9999']], [['x', '1190'], ['w', '9999', true]], [['x', '-9999'], ['w', '9999']]]) {
    for (const g of type(pair(), ...steps)) assert.ok(g.x >= -1200 && g.x <= 2400 && g.y >= -800 && g.y <= 1600 && g.w >= 10 && g.w <= 2400 && g.h >= 10 && g.h <= 1600, `${JSON.stringify(steps)}: ${JSON.stringify(g)}`);
  }
  assert.deepEqual(type(pair(), ['x', '100']).map((g) => g.x), [100, 400]);
});

test('the middle of a third is for the middle of an item only', () => {
  assert.deepEqual(A.middles(1200, 3), [200, 600, 1000]);
  assert.deepEqual(A.nearest([52, 202, 352], [0, 400], 7, [200]), { by: -2, at: 200 });
  assert.equal(A.nearest([199, 299, 399], [0, 410], 7, [200]), null);
});

test('resizing several keeps them together: what touches still touches, and text grows too', () => {
  const list = [item('a', 100, 100, 33, 100), item('b', 133, 100, 34, 100), item('t', 167, 100, 33, 20, { type: 'label', options: { text: 'N', size: 20 } })];
  A.fit(list, A.bounds(list), { x: 100, y: 100, w: 150, h: 150 });
  assert.equal(list[0].x + list[0].w, list[1].x);
  assert.equal(list[1].x + list[1].w, list[2].x);
  assert.equal(list[2].x + list[2].w, 250);
  assert.equal(list[2].options.size, 30);
  // Never smaller than the host takes, and text stays in its limits.
  A.fit(list, A.bounds(list), { x: 0, y: 0, w: 1, h: 1 });
  assert.ok(list.every((g) => g.w >= 10 && g.h >= 10) && list[2].options.size === 6);
});

test('guides: the middle, thirds and quarters of the layout, and the other items', () => {
  assert.deepEqual(A.lines(LAYOUT, 2, []).x, [0, 1920, 960]);
  assert.deepEqual(A.lines(LAYOUT, 3, []).x, [0, 1920, 640, 1280]);
  assert.deepEqual(A.lines(LAYOUT, 1, []).y, [0, 720]);
  assert.deepEqual(A.lines(LAYOUT, 1, [item('a', 100, 0, 50, 720)]).x, [0, 1920, 100, 125, 150]);
  assert.deepEqual(A.nearest([95, 200], [100, 197], 6), { by: -3, at: 197 });
  assert.equal(A.nearest([50], [100], 6), null);
});

test('paste into another layout: the same place, the same order, one group of its own', () => {
  const from = [item('plate', 200, 100, 400, 300, { type: 'panel' }), item('dial1', 250, 150, 100, 100, { group: 'Engine' }), item('dial2', 400, 150, 100, 100, { group: 'Engine' })];
  const clip = A.copied(from, ['dial2', 'plate', 'dial1'], { id: 'one' });
  assert.equal(clip.from, 'one');
  const there = [item('dial1', 0, 0, 50, 50, { group: 'Engine' }), item('panel1', 0, 0, 50, 50, { type: 'panel' })];
  const got = A.pasted(clip, there, { id: 'two', width: 1200, height: 800 });
  assert.equal(ids(got), 'panel2 dial2 dial3');
  assert.deepEqual(got.map((g) => g.group), [undefined, 'Engine 2', 'Engine 2']);
  assert.deepEqual(got.map(box), from.map(box));
  assert.equal(ids(from), 'plate dial1 dial2', 'what was copied stays');
  got[1].options.max = 5;
  assert.deepEqual(clip.gauges[1].options, {}, 'and pasting it again gives it as it was copied');
});

test('paste beside itself, and into a layout that is too small', () => {
  const list = [item('a', 100, 100), item('b', 1820, 620)];
  const again = A.pasted(A.copied(list, ['a'], LAYOUT), list, LAYOUT, 2);
  assert.deepEqual(box(again[0]), [150, 150, 100, 100]);
  assert.deepEqual(box(A.pasted(A.copied(list, ['b'], LAYOUT), list, LAYOUT, 1)[0]), [1820, 620, 100, 100], 'at the edge it stays inside');
  const small = { id: 's', width: 600, height: 400 };
  const got = A.pasted(A.copied(list, ['a', 'b'], LAYOUT), [], small);
  const b = A.bounds(got);
  assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= 600 && b.y + b.h <= 400, JSON.stringify(b));
  assert.equal(got[0].w, got[0].h, 'round stays round');
});
