// Layout store (src/layouts.mjs): button items, and default layouts added by a newer version.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LayoutStore } from '../src/layouts.mjs';

function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-layouts-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const layout = (gauges) => ({ id: 'test', name: 'Test', width: 1200, height: 800, gauges });
const button = (options) => ({ id: 'b1', type: 'button', x: 0, y: 0, w: 120, h: 60, options });

test('the ready-made layouts come back as they came; one that was changed or renamed stays as a copy', (t) => {
  const dir = scratch(t), store = new LayoutStore(dir), first = store.list().map((l) => l.id), came = structuredClone(store.defaults()), ready = (id) => came.find((l) => l.id === id);
  assert.deepEqual(store.restoreAll(), { ids: [], copies: [] }, 'nothing to do');
  const six = store.save({ ...ready('six-pack'), gauges: [] }), radios = store.save({ ...ready('engine-radios'), name: 'My C206 panel' });
  store.save(layout([]));
  store.delete('g1000-mfd-bezel');
  assert.deepEqual(store.restoreAll(), { ids: ['six-pack', 'engine-radios', 'g1000-mfd-bezel'], copies: [{ of: 'six-pack', name: 'Six-pack (yours)' }, { of: 'engine-radios', name: 'My C206 panel' }] });
  const now = new LayoutStore(dir).list(), at = (id) => now.find((l) => l.id === id);
  for (const id of first) assert.deepEqual(at(id), store.validate(ready(id)), id);
  assert.deepEqual(at('six-pack-2'), { ...six, id: 'six-pack-2', name: 'Six-pack (yours)' });
  assert.deepEqual(at('engine-radios-2'), { ...radios, id: 'engine-radios-2' });
  assert.ok(at('test'));
  assert.deepEqual(store.restoreAll(), { ids: [], copies: [] }, 'no more copies the next time');
  store.save({ ...ready('six-pack'), gauges: [] });
  assert.deepEqual(store.restoreAll().copies, [{ of: 'six-pack', name: 'Six-pack (yours 2)' }], 'changed again: a name of its own');
});

test('a ready-made layout that is saved as it came does not count as changed, and later versions of it still come', (t) => {
  const dir = scratch(t), store = new LayoutStore(dir), bezel = store.defaults().find((l) => l.id === 'g1000-pfd-bezel');
  assert.notEqual(JSON.stringify(store.save(bezel)), JSON.stringify(bezel), 'saved with its settings in another order');
  assert.equal(store.readyMade()['g1000-pfd-bezel'], 'same');
  const radios = structuredClone(store.defaults().find((l) => l.id === 'engine-radios')), dial = radios.gauges.find((g) => Object.keys(g.options ?? {}).length > 1);
  dial.options = Object.fromEntries(Object.entries(dial.options).reverse());
  store.save(radios);
  assert.equal(store.readyMade()['engine-radios'], 'same');
  const [was] = store.layouts.filter((l) => l.id === 'six-pack'), newer = { ...was, later: 'a setting of a newer version' };
  store.layouts = store.layouts.map((l) => (l === was ? newer : l));
  assert.equal(store.readyMade()['six-pack'], 'changed', 'this version cannot know what it is, so it is kept');
  store.layouts = store.layouts.map((l) => (l === newer ? was : l));
  store.defaultsSeen = { ...store.defaultsSeen, 'six-pack': null, 'g1000-pfd-bezel': null }; // as older versions wrote it
  assert.deepEqual(store.restoreAll(), { ids: [], copies: [] });
  const again = new LayoutStore(dir), seen = new LayoutStore(scratch(t)).defaultsSeen;
  assert.deepEqual(again.defaultsSeen, seen);
  assert.equal(JSON.stringify(again.list().find((l) => l.id === bezel.id)), JSON.stringify(bezel));
});

test('a button keeps its label, event and round flag; anything else is dropped', (t) => {
  const store = new LayoutStore(scratch(t));
  const saved = store.save(layout([button({ label: 'SOFT 1', event: 'AS1000_PFD_SOFTKEYS_1', round: true, script: 'x' })]));
  assert.deepEqual(saved.gauges[0].options, { label: 'SOFT 1', event: 'AS1000_PFD_SOFTKEYS_1', round: true });
});

test('a button without a valid event name is not saved', (t) => {
  const store = new LayoutStore(scratch(t));
  for (const event of [undefined, '', '(>K:TOGGLE_MASTER_BATTERY)', 'A B']) {
    assert.throws(() => store.save(layout([button({ label: 'X', event })])), /cockpit event name/, String(event));
  }
});

test('the default layouts include the G1000 bezels, and every button in them is valid', (t) => {
  const store = new LayoutStore(scratch(t));
  for (const id of ['g1000-pfd-bezel', 'g1000-mfd-bezel']) {
    const l = store.list().find((x) => x.id === id);
    assert.ok(l, id);
    assert.doesNotThrow(() => store.save(l));
    assert.ok(l.gauges.filter((g) => g.type === 'button').length >= 20, 'keys');
    assert.ok(l.gauges.filter((g) => g.type === 'knob').length >= 8, 'knobs');
    assert.equal(l.gauges[0].type, 'panel', 'the plate is drawn first');
  }
});

test('saved layouts from an older version get the new default layouts once; a deleted one stays deleted', (t) => {
  const dir = scratch(t);
  // An older version's file: no defaultsSeen, the user kept six-pack and has a layout of their own.
  const own = { id: 'mine', name: 'Mine', width: 1200, height: 800, gauges: [] };
  const six = new LayoutStore(scratch(t)).list().find((l) => l.id === 'six-pack');
  fs.writeFileSync(path.join(dir, 'layouts.json'), JSON.stringify({ layouts: [six, own] }));
  const store = new LayoutStore(dir);
  assert.deepEqual(store.list().map((l) => l.id), ['six-pack', 'mine', 'g1000-pfd-bezel', 'g1000-mfd-bezel']);
  store.delete('g1000-mfd-bezel');
  assert.deepEqual(new LayoutStore(dir).list().map((l) => l.id), ['six-pack', 'mine', 'g1000-pfd-bezel']);
});

test('a newer version of a default layout replaces an unedited copy, never an edited one', (t) => {
  const dir = scratch(t);
  const store = new LayoutStore(dir);
  const file = path.join(dir, 'layouts.json');
  store.persist();
  // Pretend this PC got an older version of both bezels, then the user edited the MFD one.
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  const old = (id) => ({ ...j.layouts.find((l) => l.id === id), width: 1600, height: 940, gauges: [] });
  for (const id of ['g1000-pfd-bezel', 'g1000-mfd-bezel']) {
    const i = j.layouts.findIndex((l) => l.id === id);
    j.layouts[i] = old(id);
    j.defaultsSeen[id] = crypto.createHash('sha1').update(JSON.stringify(j.layouts[i])).digest('hex');
  }
  j.layouts.find((l) => l.id === 'g1000-mfd-bezel').name = 'My MFD';
  fs.writeFileSync(file, JSON.stringify(j));
  const again = new LayoutStore(dir).list();
  assert.equal(again.find((l) => l.id === 'g1000-pfd-bezel').width, store.list().find((l) => l.id === 'g1000-pfd-bezel').width, 'unedited: updated');
  assert.equal(again.find((l) => l.id === 'g1000-mfd-bezel').name, 'My MFD', 'edited: kept');
  assert.equal(new LayoutStore(dir).list().find((l) => l.id === 'g1000-mfd-bezel').name, 'My MFD', 'and stays kept');
});

test('the PFD bezel has the autopilot keys, the MFD bezel does not', (t) => {
  const store = new LayoutStore(scratch(t));
  const events = (id) => store.list().find((l) => l.id === id).gauges.filter((g) => g.type === 'button').map((g) => g.options.event);
  assert.ok(events('g1000-pfd-bezel').includes('K:AP_MASTER'));
  assert.ok(!events('g1000-mfd-bezel').some((e) => e.startsWith('K:AP')));
});

test('a knob keeps its ring events and push; a single knob has no inner ring', (t) => {
  const store = new LayoutStore(scratch(t));
  const knob = (options) => ({ id: 'k1', type: 'knob', x: 0, y: 0, w: 130, h: 130, options });
  const dual = store.save(layout([knob({ label: 'ALT', outer: { inc: 'K:AP_ALT_VAR_INC:1000', dec: 'K:AP_ALT_VAR_DEC:1000' }, inner: { inc: 'K:AP_ALT_VAR_INC', dec: 'K:AP_ALT_VAR_DEC' }, push: 'X_PUSH', extra: 1 })]));
  assert.deepEqual(dual.gauges[0].options, { label: 'ALT', outer: { inc: 'K:AP_ALT_VAR_INC:1000', dec: 'K:AP_ALT_VAR_DEC:1000' }, inner: { inc: 'K:AP_ALT_VAR_INC', dec: 'K:AP_ALT_VAR_DEC' }, push: 'X_PUSH' });
  const single = store.save(layout([knob({ outer: { inc: 'A_INC', dec: 'A_DEC' }, inner: {} })]));
  assert.equal(single.gauges[0].options.inner, undefined);
  assert.throws(() => store.save(layout([knob({ outer: { inc: 'A_INC' } })])), /turn left/);
  assert.throws(() => store.save(layout([knob({ outer: { inc: 'A_INC', dec: '1 (>K:X)' } })])), /event name/);
});

test('panels and labels: only known looks and sensible sizes', (t) => {
  const store = new LayoutStore(scratch(t));
  const saved = store.save(layout([
    { id: 'p', type: 'panel', x: 0, y: 0, w: 1200, h: 800, options: { style: 'weird' } },
    { id: 'l', type: 'label', x: 0, y: 0, w: 100, h: 30, options: { text: 'NAV', size: 9999, align: 'sideways' } },
  ]));
  assert.deepEqual(saved.gauges[0].options, { style: 'bezel' });
  assert.deepEqual(saved.gauges[1].options, { text: 'NAV', size: 200, align: 'center' });
});

test('text and plates: a colour, several lines, and a group; what is not one is dropped, and what has none stays as it was', (t) => {
  const store = new LayoutStore(scratch(t));
  const item = (id, type, options, group) => ({ id, type, x: 0, y: 0, w: 100, h: 30, options, group });
  const saved = store.save(layout([
    item('p', 'panel', { style: 'frame', color: '#5D7382' }, ' Engine 1 '),
    item('l', 'label', { text: 'a\nb', color: '#ffd27f' }, 'Engine 1'),
    item('q', 'panel', { style: 'bezel', color: 'red' }, '   '),
    item('m', 'label', { text: 'x'.repeat(500), color: '#fff' }, { a: 1 }),
  ]));
  assert.deepEqual(saved.gauges.map((g) => [g.options.color, g.group]), [['#5d7382', 'Engine 1'], ['#ffd27f', 'Engine 1'], [undefined, undefined], [undefined, undefined]]);
  assert.equal(saved.gauges[1].options.text, 'a\nb');
  assert.equal(saved.gauges[3].options.text.length, 200);
  assert.ok(saved.gauges.slice(2).every((g) => !('group' in g) && !('color' in g.options)), 'left out, not empty');
});

test('the order of the list: as asked, kept in the file, and nothing gets lost', (t) => {
  const dir = scratch(t), store = new LayoutStore(dir), ids = () => store.list().map((l) => l.id), before = ids();
  const wanted = [...before].reverse();
  store.order(wanted);
  assert.deepEqual(ids(), wanted);
  assert.deepEqual(new LayoutStore(dir).list().map((l) => l.id), wanted, 'also after a restart');
  store.order([before[1], 'gone', 5]); // from a page that does not know the others
  assert.deepEqual(ids(), [before[1], ...wanted.filter((id) => id !== before[1])]);
  for (const bad of [undefined, null, 'x', {}, []]) { const now = ids(); store.order(bad); assert.deepEqual(ids(), now); }
});

test('a failed write while updating the saved file keeps the layouts that were read', (t) => {
  const dir = scratch(t);
  const mine = layout([button({ label: 'MINE', event: 'AS1000_PFD_SOFTKEYS_1' })]);
  // An older file (no defaultsSeen): loading it writes the file again, and that write fails.
  fs.writeFileSync(path.join(dir, 'layouts.json'), JSON.stringify({ layouts: [mine] }));
  fs.mkdirSync(path.join(dir, 'layouts.json.tmp')); // a folder where the temporary file goes: the write fails
  const store = new LayoutStore(dir);
  assert.ok(store.list().some((l) => l.id === 'test' && l.gauges[0].options.label === 'MINE'), 'my layout is still there');
});

test('a file that cannot be read is kept under another name, not written over', (t) => {
  for (const text of ['{"layouts": [{"id": "mine"', '{"other": 1}', 'null']) {
    const dir = scratch(t), file = path.join(dir, 'layouts.json');
    fs.writeFileSync(file, text);
    const store = new LayoutStore(dir);
    assert.ok(store.list().length, 'the defaults meanwhile');
    store.save(layout([]));
    const kept = fs.readdirSync(dir).filter((f) => f.startsWith('layouts.unreadable-'));
    assert.equal(kept.length, 1);
    assert.equal(fs.readFileSync(path.join(dir, kept[0]), 'utf8'), text);
  }
});

test('a file that another program has open is never written over, and is read as soon as that ends', (t) => {
  const dir = scratch(t), file = path.join(dir, 'layouts.json'), mine = JSON.stringify({ layouts: [{ ...layout([]), id: 'mine', name: 'Mine' }], defaultsSeen: {} });
  fs.writeFileSync(file, mine);
  let locked = true;
  const read = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (f, ...a) => { if (f === file && locked) throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' }); return read(f, ...a); });
  const store = new LayoutStore(dir);
  assert.ok(store.list().length, 'the defaults meanwhile');
  for (const change of [() => store.save(layout([])), () => store.delete('six-pack'), () => store.restore(['six-pack'])]) assert.throws(change, /another program is using layouts\.json/);
  assert.equal(read(file, 'utf8'), mine);
  locked = false;
  assert.throws(() => store.save(layout([])), /look at what is there/); // made on the defaults: refused once
  store.save(layout([]));
  const now = JSON.parse(read(file, 'utf8')).layouts.map((l) => l.id);
  assert.ok(now.includes('mine') && now.includes('test'));
  assert.deepEqual(fs.readdirSync(dir), ['layouts.json'], 'nothing had to be set aside');
});

test('a file that can be neither read nor set aside is not written over either', (t) => {
  const dir = scratch(t), file = path.join(dir, 'layouts.json');
  fs.writeFileSync(file, '{"layouts": [');
  t.mock.method(fs, 'renameSync', () => { throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); });
  const store = new LayoutStore(dir);
  assert.throws(() => store.save(layout([])), /nothing can be saved/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{"layouts": [');
});

test('what could not be written does not count', (t) => {
  const store = new LayoutStore(scratch(t)), before = store.list(), seen = store.defaultsSeen;
  store.save({ ...layout([{ id: 'c', type: 'component', x: 0, y: 0, w: 90, h: 90, options: { component: 'x', values: { a: '1' } } }]) });
  const saved = JSON.stringify(store.list());
  assert.notEqual(store.list(), before, 'a list that was given out stays as it was');
  let told = 0;
  store.on('change', () => told++);
  t.mock.method(fs, 'writeFileSync', () => { throw new Error('ENOSPC'); });
  for (const change of [() => store.save({ ...layout([]), name: 'New' }), () => store.delete('test'), () => store.renameFields([{ id: 'x', renamed: { a: 'b' } }]), () => store.restore(['six-pack']), () => store.restoreAll()]) assert.throws(change, /ENOSPC/);
  assert.equal(JSON.stringify(store.list()), saved);
  assert.deepEqual(store.defaultsSeen, seen);
  assert.equal(told, 0);
});

test('a damaged layout in the file is left out, and the file as it was is kept', (t) => {
  const dir = scratch(t), bad = [null, 'x', { id: 'a' }, { id: 'b', gauges: [null] }, { id: 'c', gauges: [{ type: 'component' }] }, { id: 'd', gauges: [{ type: 'component', options: { component: 'x' } }] }, { id: 'six-pack', gauges: 'broken' }];
  const text = JSON.stringify({ layouts: [...bad, { ...layout([]), id: 'good' }], defaultsSeen: {} });
  fs.writeFileSync(path.join(dir, 'layouts.json'), text);
  const ids = new LayoutStore(dir).list().map((l) => l.id);
  assert.ok(ids.includes('six-pack'), 'one that came with CockpitCast comes back');
  assert.ok(ids.includes('good') && !ids.some((id) => ['a', 'b', 'c', 'd'].includes(id)));
  const kept = fs.readdirSync(dir).filter((f) => f.startsWith('layouts.unreadable-'));
  assert.equal(fs.readFileSync(path.join(dir, kept[0]), 'utf8'), text);
  new LayoutStore(dir);
  assert.equal(fs.readdirSync(dir).length, 2, 'once');
});

test("an instrument's settings: numbers are numbers, and nothing else gets in; those of the default layouts stay as they are", (t) => {
  const store = new LayoutStore(scratch(t)), html = '"><img src=x onerror=alert(1)>';
  const saved = (type, options) => store.save(layout([{ id: 'g', type, x: 0, y: 0, w: 100, h: 100, options }])).gauges[0].options;
  assert.deepEqual(saved('dial', { min: html, max: '50', majorStep: null, minorStep: [1], var: 'rpm', label: html.repeat(9), showValue: false, other: { a: 1 }, 'x y': 1, arcs: [{ from: html, to: 5, color: 'green' }, null], redlineVar: '' }), { max: 50, var: 'rpm', label: html.repeat(9).slice(0, 80), showValue: false, arcs: [{ to: 5, color: 'green' }, {}], redlineVar: '' });
  assert.deepEqual(saved('asi', { white: [40, 85], green: [html, 1], yellow: [1, 2, 3], vne: 163 }), { white: [40, 85], vne: 163 });
  assert.deepEqual(saved('vsi', 'x'), {});
  assert.deepEqual(saved('altimeter', { style: 'drum' }), { style: 'drum' });
  for (const l of store.defaults()) assert.deepEqual(store.save(l), l, l.id);
});

test('a field of a component gets another short name: every layout keeps what it says for it', (t) => {
  const store = new LayoutStore(scratch(t));
  const item = (id, component, values) => ({ id, type: 'component', x: 0, y: 0, w: 100, h: 100, options: { component, values } });
  store.save(layout([item('a', 'switch', { control: 'B:PITOT', label: 'PITOT', old: '1' }), item('b', 'knob', { control: 'B:X' }), item('c', 'switch', {})]));
  const values = () => store.list().find((l) => l.id === 'test').gauges.map((g) => g.options.values);
  let told = 0;
  store.on('change', () => told++);
  // "old" was removed from the component, and another field has its name now.
  const rename = (renamed) => store.renameFields([{ id: 'switch', renamed }]);
  rename({ control: 'switch_name', label: 'old' });
  assert.deepEqual(values(), [{ switch_name: 'B:PITOT', old: 'PITOT' }, { control: 'B:X' }, {}]);
  rename({ switch_name: 'old', old: 'switch_name' });
  assert.deepEqual(values()[0], { old: 'B:PITOT', switch_name: 'PITOT' }, 'two that swap');
  assert.equal(told, 2);
  for (const none of [undefined, null, {}, { nothere: 'x' }, { old: 'Not a name' }, { old: '__proto__' }, 'x', [1]]) rename(none);
  assert.equal(told, 2, 'nothing to change: nothing is told');
});

test('every instrument that can be inserted can be saved, with its options; an unknown one cannot', (t) => {
  const store = new LayoutStore(scratch(t));
  const editor = fs.readFileSync(new URL('../public/editor.html', import.meta.url), 'utf8');
  const types = [...editor.match(/const TYPES = \{([\s\S]*?)\};/)[1].matchAll(/(\w+): '/g)].map((m) => m[1]);
  assert.ok(types.includes('hsi') && types.includes('cdi'), types.join());
  const instruments = types.filter((type) => !['glass', 'button', 'knob', 'panel', 'label', 'component'].includes(type));
  for (const type of instruments) assert.equal(store.save(layout([{ id: 'g', type, x: 0, y: 0, w: 300, h: 300, options: {} }])).gauges[0].type, type);
  for (const [type, options] of [['hsi', { source: 'auto' }], ['hsi', { nav: 2 }], ['cdi', { source: 'gps' }]]) {
    assert.deepEqual(store.save(layout([{ id: 'g', type, x: 0, y: 0, w: 300, h: 300, options }])).gauges[0].options, options);
  }
  assert.throws(() => store.save(layout([{ id: 'g', type: 'radar', x: 0, y: 0, w: 300, h: 300, options: {} }])), /unknown type/);
});
