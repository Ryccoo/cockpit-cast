// Components and layouts together, when one of the two files cannot be read or written: nothing is lost, and what one
// says for the other stays right. The host's own ClientServer, without a network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ClientServer } from '../src/clientServer.mjs';
import { ComponentStore } from '../src/components.mjs';
import { LayoutStore } from '../src/layouts.mjs';

/// The sim's values, as simValues.mjs gives them. wrong: { value: why it does not work }.
class Values extends EventEmitter {
  wrong = {};
  setWanted() {}
  value() { return 0; }
  error(key) { return this.wrong[key] ?? null; }
  setRecording() {}
}
const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cc-files-'));
/// A host on this folder with one editor: say(message) returns what it is told then.
function host(dir) {
  const layouts = new LayoutStore(dir), components = new ComponentStore(dir), simValues = new Values(), hub = Object.assign(new EventEmitter(), { list: () => [] });
  const s = new ClientServer({ port: 0, hub, getStatus: () => ({}), layouts, components, simValues, version: 'test' });
  for (const timer of [s.appsTimer, s.pingTimer, s.touchTimer]) clearInterval(timer);
  let sent = [];
  const c = { id: 1, local: true, kind: 'editor', subs: new Map(), ws: { readyState: 1, bufferedAmount: 0, send: (x) => sent.push(JSON.parse(x)) } };
  s.clients.add(c);
  return { s, c, layouts, components, simValues, say: (m) => { sent = []; s.onMessage(c, m); return sent; } };
}
const component = (field = 'ctl') => ({ id: 'sw', name: 'sw', width: 100, height: 100, fields: [{ id: field, name: 'C', kind: 'control', value: 'L:DEFAULT' }], parts: [], areas: [{ type: 'press', x: 0, y: 0, w: 9, h: 9, events: [`$${field}:!`] }] });
const layout = (values, id = 'sw') => ({ id: 'mine', name: 'mine', width: 500, height: 500, gauges: [{ id: 'a', type: 'component', x: 0, y: 0, w: 90, h: 90, options: { component: id, values } }] });
const valuesIn = (list) => list.find((l) => l.id === 'mine')?.gauges[0].options.values;
const onDisk = (dir) => valuesIn(JSON.parse(fs.readFileSync(path.join(dir, 'layouts.json'), 'utf8')).layouts);
const errors = (messages) => messages.filter((m) => m.type === 'error').map((m) => m.message);
/// A folder with this component on a layout.
function made() {
  const dir = scratch();
  new ComponentStore(dir).save(component());
  new LayoutStore(dir).save(layout({ ctl: 'L:MINE' }));
  return dir;
}
/// These files are open in another program, until free(file).
function lock(t, ...files) {
  const locked = new Set(files), read = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (f, ...a) => { if (locked.has(f)) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); return read(f, ...a); });
  return (f) => locked.delete(f);
}

test('a component that cannot be saved: the layouts are not put back to what the host had before it could read them', (t) => {
  const dir = made(), file = (n) => path.join(dir, n), free = lock(t, file('layouts.json'), file('components.json')), h = host(dir);
  free(file('layouts.json')); // and components.json not yet
  assert.match(errors(h.say({ type: 'saveComponent', component: component('taxi'), renamed: { ctl: 'taxi' } }))[0], /another program/);
  assert.deepEqual(onDisk(dir), { ctl: 'L:MINE' });
  free(file('components.json'));
  assert.match(errors(h.say({ type: 'saveComponent', component: component('taxi'), renamed: { ctl: 'taxi' } }))[0], /look at what is there/);
  assert.deepEqual(errors(h.say({ type: 'saveComponent', component: component('taxi'), renamed: { ctl: 'taxi' } })), []);
  assert.deepEqual(onDisk(dir), { taxi: 'L:MINE' });
});

test('a change made while the defaults were shown does not take the place of what the file has', (t) => {
  const dir = scratch(), file = (n) => path.join(dir, n), nameOf = (store, id) => store.list().find((x) => x.id === id).name;
  new LayoutStore(dir).save({ ...layout({}), id: 'my-layout', name: 'My own' });
  new ComponentStore(dir).save({ ...component(), id: 'my-panel', name: 'My own' });
  const free = lock(t, file('layouts.json'), file('components.json')), h = host(dir);
  // The window does not know these two, so new ones get the same ids.
  const say = [{ type: 'saveLayout', layout: { ...layout({}), id: 'my-layout', name: 'New' } }, { type: 'saveComponent', component: { ...component(), id: 'my-panel', name: 'New' } }];
  for (const m of say) assert.match(errors(h.say(m))[0], /another program/);
  free(file('layouts.json'));
  free(file('components.json'));
  for (const m of say) assert.match(errors(h.say(m))[0], /look at what is there/);
  assert.deepEqual([nameOf(h.layouts, 'my-layout'), nameOf(h.components, 'my-panel')], ['My own', 'My own']);
  for (const m of say) assert.deepEqual(errors(h.say(m)), [], 'now they know');
});

test('what people made of a ready-made switch cannot be read: screens show no switch, not the delivered one that works another control', (t) => {
  const dir = scratch(), file = path.join(dir, 'components.json'), first = host(dir), mine = JSON.parse(JSON.stringify(first.components.get('toggle-switch')).replaceAll('B:DEICE_PITOT_1', 'L:PUMP'));
  first.say({ type: 'saveComponent', component: mine });
  first.say({ type: 'saveLayout', layout: layout({ label: 'PUMP' }, 'toggle-switch') });
  const def = (h) => h.components.expand(h.layouts.list()).find((l) => l.id === 'mine').gauges[0].options.def, sends = (h) => def(h).areas[0].positions[1].events;
  assert.deepEqual(sends(first), ['L:PUMP:1']);
  const free = lock(t, file), h = host(dir);
  assert.equal(def(h), null);
  free(file);
  h.components.ready(true);
  assert.deepEqual(sends(h), ['L:PUMP:1']);
  // Damaged: gone until the person puts it back.
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  j.components.find((c) => c.id === 'toggle-switch').parts = 'broken';
  fs.writeFileSync(file, JSON.stringify(j));
  const later = host(dir);
  assert.deepEqual([def(later), later.components.readyMade()['toggle-switch']], [null, 'deleted']);
  assert.deepEqual(errors(later.say({ type: 'restoreComponents', ids: ['toggle-switch'] })), []);
  assert.deepEqual(sends(later), ['B:DEICE_PITOT_1:1']);
});

test('the layouts cannot be written: the component is as before; and when it cannot be put back either, layouts still say it for the right field', (t) => {
  const dir = made(), h = host(dir), rename = fs.renameSync, change = { type: 'saveComponent', component: component('taxi'), renamed: { ctl: 'taxi' } };
  const presses = (x) => x.components.expand(x.layouts.list()).find((l) => l.id === 'mine').gauges[0].options.def.areas[0].events;
  let wrong = (to) => to.endsWith('layouts.json');
  t.mock.method(fs, 'renameSync', (a, b) => { if (wrong(String(b))) throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); return rename(a, b); });
  assert.match(errors(h.say(change))[0], /layouts.json cannot be written/);
  assert.deepEqual([h.components.get('sw').fields[0].id, onDisk(dir), presses(h)], ['ctl', { ctl: 'L:MINE' }, ['L:MINE:!']]);
  let written = 0;
  wrong = (to) => to.endsWith('layouts.json') || (to.endsWith('components.json') && ++written > 1);
  assert.match(errors(h.say(change))[0], /layouts.json cannot be written/);
  assert.deepEqual([h.components.get('sw').fields[0].id, onDisk(dir)], ['taxi', { ctl: 'L:MINE' }]);
  assert.deepEqual(presses(h), ['L:MINE:!']);
  assert.deepEqual(presses(host(dir)), ['L:MINE:!'], 'also after the next start');
});

test('a file whose layouts cannot be saved leaves no components behind', (t) => {
  const dir = scratch(), h = host(dir), rename = fs.renameSync, count = h.components.list().length;
  t.mock.method(fs, 'renameSync', (a, b) => { if (String(b).endsWith('layouts.json')) throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); return rename(a, b); });
  assert.throws(() => h.components.importFile({ cockpitcast: 1, components: [{ ...component(), id: 'with' }], layouts: [layout({}, 'with')] }, h.layouts), /cannot be written/);
  assert.deepEqual([h.components.list().length, new ComponentStore(dir).get('with')], [count, null]);
});

test('a file that another program has open for a moment is written all the same', (t) => {
  const store = new LayoutStore(scratch()), rename = fs.renameSync;
  let busy = 2;
  t.mock.method(fs, 'renameSync', (a, b) => { if (busy-- > 0) throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); return rename(a, b); });
  store.save(layout({}));
  assert.ok(new LayoutStore(path.dirname(store.file)).list().some((l) => l.id === 'mine'));
});

test('no room on the disk: a component and the layouts change together or not at all', (t) => {
  const dir = scratch(), h = host(dir), d = h.components.defaults().find((x) => x.id === 'toggle-switch');
  const withName = (c, from, to) => JSON.parse(JSON.stringify(c).replaceAll(`$${from}`, `$${to}`).replace(`"id":"${from}"`, `"id":"${to}"`)), changed = withName(d, 'label', 'title');
  h.say({ type: 'saveComponent', component: changed, renamed: { label: 'title' } });
  h.say({ type: 'saveLayout', layout: layout({ title: 'MINE' }, d.id) });
  const write = fs.writeFileSync, full = t.mock.method(fs, 'writeFileSync', (f, ...a) => { if (String(f).includes('components.json')) throw new Error('ENOSPC'); return write(f, ...a); });
  assert.deepEqual(errors(h.say({ type: 'restoreComponents', ids: [d.id] })), ['ENOSPC']);
  assert.deepEqual([valuesIn(h.layouts.list()), onDisk(dir), h.components.get(d.id).fields[0].id], [{ title: 'MINE' }, { title: 'MINE' }, 'title']);
  assert.match(errors(h.say({ type: 'saveComponent', component: withName(changed, 'title', 'words'), renamed: { title: 'words' } }))[0], /ENOSPC/);
  assert.deepEqual(onDisk(dir), { title: 'MINE' });
  full.mock.restore();
  assert.deepEqual(errors(h.say({ type: 'restoreComponents', ids: [d.id] })), []);
  assert.deepEqual(onDisk(dir), { label: 'MINE' });
  assert.equal(h.components.readyMade()[d.id], 'same');
  // A layout that was open meanwhile, saved with the names of before.
  h.say({ type: 'saveLayout', layout: layout({ title: 'LATER' }, d.id) });
  assert.deepEqual(onDisk(dir), { label: 'LATER' });
});

test('layouts that cannot be read: a component is not deleted, it may be on one of them; a file with only components is taken in', (t) => {
  const dir = made(), free = lock(t, path.join(dir, 'layouts.json')), h = host(dir);
  assert.match(errors(h.say({ type: 'deleteComponent', id: 'sw' }))[0], /another program/);
  assert.ok(h.components.get('sw'));
  assert.match(errors(h.say({ type: 'restoreLayouts' }))[0], /layouts not put back: another program/);
  const { components, layouts } = h.components.importFile({ cockpitcast: 1, components: [{ ...component(), id: 'new' }] }, h.layouts);
  assert.deepEqual([components, layouts], [['new'], []]);
  assert.throws(() => h.components.importFile({ cockpitcast: 1, components: [{ ...component(), id: 'with' }], layouts: [layout({}, 'with')] }, h.layouts), /another program/);
  assert.equal(h.components.get('with'), null, 'all of a file or nothing');
  free(path.join(dir, 'layouts.json'));
  assert.match(errors(h.say({ type: 'deleteComponent', id: 'sw' }))[0], /is on "mine"/);
});

test('a file in use is read by itself as soon as it can be, and everybody is told', async (t) => {
  const dir = made(), file = path.join(dir, 'layouts.json'), free = lock(t, file), store = new LayoutStore(dir);
  assert.equal(valuesIn(store.list()), undefined);
  store.lookAgain(20);
  setTimeout(() => free(file), 60);
  // (The look is no reason for a host to stay alive; here somebody waits for it.)
  const alive = setTimeout(() => {}, 5000), [list] = await once(store, 'change');
  clearTimeout(alive);
  assert.deepEqual(valuesIn(list), { ctl: 'L:MINE' });
  assert.equal(store.held, false);
});

test('two windows give the same field another short name, one after the other: the layouts follow both', () => {
  const dir = made(), h = host(dir);
  h.say({ type: 'saveComponent', component: component('one'), renamed: { ctl: 'one' } });
  h.say({ type: 'saveComponent', component: component('two'), renamed: { ctl: 'two' } });
  assert.deepEqual(onDisk(dir), { two: 'L:MINE' });
});

test('a value that did not work and works now: the screen is told, also when it asked for others in between', () => {
  const h = host(scratch()), ask = (vars) => h.say({ type: 'subscribeData', maxHz: 60, vars }).filter((m) => m.type === 'dataErrors').map((m) => m.errors);
  assert.deepEqual(ask(['[L:A]']), [{}], 'the first time always: the screen may remember another connection');
  h.simValues.wrong = { '[B:DEICE]': 'this aircraft has no control "DEICE"' };
  assert.deepEqual(ask(['[B:DEICE]']), [h.simValues.wrong]);
  assert.deepEqual(ask(['[B:DEICE]', '[L:A]']), [], 'nothing new');
  assert.deepEqual(ask([]), [{}]);
  h.simValues.wrong = {};
  assert.deepEqual(ask(['[B:DEICE]']), []);
});

test('the sim is read every frame only while a screen shows values, else now and then, and not at all for none', () => {
  const h = host(scratch()), wanted = [], ask = (maxHz) => h.say({ type: 'subscribeData', maxHz, vars: [] });
  h.s.onDataWanted = (hz) => wanted.push(hz);
  ask(2); ask(60); ask(60); ask(30); ask(2);
  const other = { ...h.c, id: 2, subs: new Map() };
  h.s.clients.add(other); h.s.onMessage(other, { type: 'subscribeData', maxHz: 60 });
  other.paused = true; h.s.dataWantedChanged();
  h.say({ type: 'unsubscribeData' });
  assert.deepEqual(wanted, [2, 60, 2, 60, 2, 0]);
});

test('a component in the file without its lists, as a person may write it, gets empty ones; the others stay as they are', () => {
  const dir = made(), file = path.join(dir, 'components.json'), j = JSON.parse(fs.readFileSync(file, 'utf8')), sw = JSON.stringify(j.components.find((c) => c.id === 'sw'));
  j.components.push({ id: 'raw', name: 'raw', width: 50, height: 50 }, { id: 'odd', name: 'odd', width: 50, height: 50, parts: [{ type: 'group', w: 20, h: 20, parts: [{ type: 'path' }] }], areas: [] });
  fs.writeFileSync(file, JSON.stringify(j));
  const store = new ComponentStore(dir), odd = store.get('odd').parts[0];
  assert.deepEqual([store.get('raw').fields, store.get('raw').parts, store.get('raw').areas], [[], [], []]);
  assert.deepEqual([odd.fields, odd.areas, odd.parts[0].points], [[], [], []]);
  assert.equal(JSON.stringify(store.get('sw')), sw);
  assert.doesNotThrow(() => store.exportFile({ components: ['raw', 'odd'] }));
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.includes('unreadable')), []);
});

test('a damaged ready-made component is left out like a deleted one: the window offers to put both back', () => {
  const dir = scratch(), file = path.join(dir, 'components.json');
  new ComponentStore(dir).delete('knob');
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  j.components.find((c) => c.id === 'selector').parts = 'broken';
  fs.writeFileSync(file, JSON.stringify(j));
  const store = new ComponentStore(dir);
  assert.equal(store.readyMade().selector, 'deleted');
  assert.equal(store.readyMade().knob, 'deleted');
  assert.equal(fs.readdirSync(dir).filter((f) => f.includes('unreadable')).length, 1);
});
