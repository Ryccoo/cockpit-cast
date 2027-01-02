// A page button turns the page of the screen it is on; a control can have another name in another aircraft. The host's own
// Screens, ClientServer and stores, with a small sim.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ClientServer } from '../src/clientServer.mjs';
import { ComponentStore } from '../src/components.mjs';
import { LayoutStore, MAX_ALSO } from '../src/layouts.mjs';
import { Screens } from '../src/screens.mjs';

const C = globalThis.CockpitComponents;
const scratch = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-pages-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

// ---- which control counts in the loaded aircraft ----
const SWITCH = { fields: [{ id: 'control', kind: 'control', value: 'B:MAIN' }, { id: 'on', kind: 'number', value: '1' }] };
const cockpit = (aircraft, controls = [], all = true) => ({ cockpit: C.cockpitOf({ aircraft, controls, all }) });
const use = (also, own) => ({ also: also.map(([control, ...names]) => ({ values: { control }, ...(names.length ? { for: names } : {}) })), ...(own ? { for: own } : {}) });
const which = (u, where, given = {}) => C.chosen(SWITCH, given, u, {}, where);

test('the control for the loaded aircraft: the one a person named for it, before any other', () => {
  const u = use([['L:A', 'a'], ['L:B', 'b', 'b2'], ['B:THERE']], ['m']);
  assert.deepEqual(['a', 'b', 'b2', 'm'].map((a) => which(u, cockpit(a, ['THERE']))), [1, 2, 2, 0]);
});
test('an aircraft nobody named: the first whose controls it has, also one that was named for another aircraft', () => {
  assert.equal(which(use([['L:A', 'a'], ['B:X'], ['B:Y', 'a']]), cockpit('new', ['Y'])), 3);
  assert.equal(which(use([['B:X'], ['B:Y']]), cockpit('new', ['X', 'Y', 'MAIN'])), 0, 'its own ones first');
});
test('an aircraft with none of them: one that may work there, not one made for another aircraft', () => {
  assert.equal(which(use([['L:A', 'a'], ['L:ANY']]), cockpit('new', ['Z'])), 2);
  assert.equal(which(use([['L:A', 'a']]), cockpit('new', ['Z'])), 0, 'none: its own ones, which say what is missing');
  // Its own one is an L: name too, made for another aircraft.
  assert.equal(which(use([['L:NEXT']], ['a']), cockpit('new', ['Z']), { control: 'L:A' }), 1);
  assert.equal(which(use([['L:NEXT', 'b']], ['a']), cockpit('new', ['Z']), { control: 'L:A' }), 0);
});
test('not known yet what the aircraft has, no aircraft, or nothing for others: its own ones', () => {
  const u = use([['B:X'], ['L:A', 'a']]);
  assert.equal(which(u, cockpit('new', [], false)), 0);
  assert.equal(which(u, cockpit(null, [], false)), 0);
  assert.equal(which(u, null), 0);
  for (const none of [null, {}, { also: [] }, { also: 'x' }, { for: ['b'] }]) assert.equal(which(none, cockpit('a', ['X'])), 0);
  assert.equal(which({ also: [null, { values: null }, { for: 'a' }] }, cockpit('a', ['MAIN'])), 0, 'not what it should be: no error');
});
test('controls in formulas and events count too; one of two that is missing is not "has them"', () => {
  const c = { fields: [{ id: 'v', kind: 'value', value: '[B:ONE] + [B:TWO, percent]' }, { id: 'e', kind: 'event', value: 'B:THREE:1' }] };
  const u = { also: [{ values: { v: '[B:ONE]', e: 'B:ONE:1' } }] };
  assert.equal(C.chosen(c, {}, u, {}, cockpit('n', ['ONE', 'TWO, percent', 'THREE'])), 0);
  assert.equal(C.chosen(c, {}, u, {}, cockpit('n', ['ONE', 'THREE'])), 1);
});
test('what follows from the control follows in the other aircraft too, and the rest stays as given', () => {
  const c = { id: 'c', name: 'c', width: 10, height: 10, fields: [...SWITCH.fields, { id: 'label', kind: 'text', value: 'X' }, { id: 'lit', kind: 'value', value: '[$control] > 0' }], parts: [{ type: 'text', x: 0, y: 0, w: 9, h: 9, text: '$label' }, { type: 'rect', x: 0, y: 0, w: 9, h: 9, bind: { visible: { v: '$lit' } } }], areas: [{ type: 'press', x: 0, y: 0, w: 9, h: 9, events: ['$control:$on'] }] };
  const def = C.resolve(c, { label: 'NAV' }, undefined, { also: [{ values: { control: 'L:NAV', on: '2' }, for: ['b'] }] }, cockpit('b'));
  assert.deepEqual([def.areas[0].events, def.parts[1].bind.visible.v, def.parts[0].text], [['L:NAV:2'], '[L:NAV] > 0', 'NAV']);
});

// ---- the whole host side ----
class Sim extends EventEmitter {
  s = { connected: true, inFlight: true, aircraft: 'a', title: 'A', liveForSec: 99 };
  status() { return this.s; }
  set(s) { Object.assign(this.s, s); this.emit('status'); }
}
class Values extends EventEmitter {
  fitted = { aircraft: 'a', controls: new Set(['BEACON']), all: true };
  setWanted() {}
  value() { return 0; }
  error() { return null; }
  setRecording() {}
  load(aircraft, controls, all = true) { this.fitted = { aircraft, controls: new Set(controls), all }; this.emit('fitted'); }
}
const item = (id, component, values = {}, more = {}) => ({ id, type: 'component', x: 0, y: 0, w: 90, h: 90, options: { component, values, ...more } });
const layout = (id, ...gauges) => ({ id, name: id, width: 500, height: 500, gauges });
/// Three layouts: home has buttons to two and gone; two one to three and one back.
async function make(t) {
  const dataDir = scratch(t), sim = new Sim(), simValues = new Values(), layouts = new LayoutStore(dataDir), components = new ComponentStore(dataDir), pressed = [];
  layouts.saveAll([layout('home', item('to2', 'page-button', { page: 'two' }), item('gone', 'page-button', { page: 'gone' }), item('sw', 'rocker-switch', { control: 'B:BEACON' }, { also: [{ values: { control: 'L:OTHER' }, for: ['b'] }] })), layout('two', item('to3', 'page-button', { page: 'three' }), item('back', 'page-button')), layout('three')]);
  const screens = new Screens({ cfg: { dataDir, screens: [{ id: '1', name: '1', steam: 'home' }, { id: '2', name: '2', steam: 'home' }], steamAfterSec: 30, screenMode: 'auto' }, sim, hook: Object.assign(new EventEmitter(), { present: () => new Set() }), registry: Object.assign(new EventEmitter(), { get: () => null, byKey: () => null, all: () => [] }), layoutDisplays: (id) => (layouts.list().some((l) => l.id === id) ? [] : null) });
  const control = Object.assign(new EventEmitter(), { allowed: true, press: (_c, e) => { if (!control.allowed) return 'not allowed'; pressed.push(e); return null; }, stateFor: () => ({}), holders: () => [] });
  const s = new ClientServer({ port: 0, hub: Object.assign(new EventEmitter(), { list: () => [] }), getStatus: () => ({}), layouts, components, simValues, screens, control, version: 'test' });
  t.after(() => { s.close(); screens.close(); });
  await s.start();
  let id = 0;
  const device = (hello) => {
    const sent = [], c = { id: ++id, local: false, kind: 'app', subs: new Map(), ws: { readyState: 1, bufferedAmount: 0, send: (x) => sent.push(JSON.parse(x)), terminate() {} } };
    s.clients.add(c);
    const say = (m) => { sent.length = 0; s.onMessage(c, m); return sent; };
    say({ type: 'hello', name: 'x', client: 'app', ...hello });
    return { c, sent, say, turn: (to) => say({ type: 'press', event: `CC:PAGE:${to}` }).filter((m) => m.type === 'pressRefused').map((m) => m.message) };
  };
  const shown = () => screens.list().map((x) => x.show.id ?? x.show.kind);
  const later = () => s.turned.clear(); // as if the 0.4 s after a turn were over
  return { s, sim, simValues, layouts, components, screens, control, pressed, device, shown, later, dataDir };
}

test('a page button turns the screen it is on, for every device that shows it, and not the others', async (t) => {
  const h = await make(t), a = h.device({ screen: '1' });
  let told = 0;
  h.screens.on('change', () => told++);
  assert.deepEqual(h.shown(), ['home', 'home']);
  assert.deepEqual(a.turn('two'), []);
  assert.deepEqual([h.shown(), h.screens.list().map((x) => !!x.page)], [['two', 'home'], [true, false]]);
  h.later(); a.turn('three');
  assert.deepEqual(h.shown(), ['three', 'home']);
  h.later(); a.turn(''); // back: what the screen shows normally, from any page
  assert.deepEqual([h.shown(), h.screens.list()[0].page], [['home', 'home'], undefined]);
  assert.equal(told, 3);
  h.later(); a.turn('');
  assert.equal(told, 3, 'nothing changed: nothing is told, so nothing is drawn again');
});
test('the window is told that the screens are saved only when they are', async (t) => {
  const h = await make(t), e = h.device({ client: 'editor' }), types = (screens) => e.say({ type: 'setScreens', screens }).map((m) => m.type);
  assert.deepEqual(types([{ id: '1', name: 'New', steam: 'two' }]), ['screensSaved']);
  t.mock.method(fs, 'writeFileSync', () => { throw new Error('ENOSPC'); });
  assert.deepEqual(types([{ id: '1', name: 'Newer', steam: 'two' }]), ['error']);
  assert.equal(h.screens.list()[0].name, 'New');
});
test('a window that is older than this host and was told the default screens: its first list is refused', async (t) => {
  const h = await make(t), old = h.device({ client: 'editor' }), now = h.device({ client: 'editor' });
  const save = (e, more) => e.say({ type: 'setScreens', screens: [{ id: '1', name: 'New', steam: 'two' }], ...more }).map((m) => m.type)[0];
  h.screens.held = true;
  h.s.broadcastScreens(h.screens.list());
  h.screens.held = false;
  assert.deepEqual([save(old), save(old)], ['error', 'screensSaved']);
  assert.deepEqual([save(now, { held: true }), save(now, { held: false })], ['error', 'screensSaved'], 'this version says it');
});
test('page buttons work where cockpit controls are not allowed; those stay refused, also in one press with a page', async (t) => {
  const h = await make(t), a = h.device({ screen: '1' });
  h.control.allowed = false;
  assert.deepEqual(a.turn('two'), []);
  h.later();
  assert.equal(a.say({ type: 'press', events: ['H:X', 'CC:PAGE:three'] }).find((m) => m.type === 'pressRefused')?.message, 'not allowed');
  assert.deepEqual([h.shown()[0], h.pressed], ['three', []]);
  h.control.allowed = true; h.later();
  a.say({ type: 'press', events: ['H:X', 'CC:PAGE:'] });
  assert.deepEqual([h.shown()[0], h.pressed], ['home', [['H:X']]], 'the sim never gets the page');
});
test('the second tap of a double tap presses nothing on the new page', async (t) => {
  const h = await make(t), a = h.device({ screen: '1' }), other = h.device({ screen: '2' });
  a.turn('two');
  a.say({ type: 'press', event: 'H:X' });
  assert.deepEqual(h.pressed, []);
  other.say({ type: 'press', event: 'H:Y' });
  assert.deepEqual(h.pressed, ['H:Y'], 'another screen is not affected');
  h.later(); a.say({ type: 'press', event: 'H:X' });
  assert.deepEqual(h.pressed, ['H:Y', 'H:X']);
});
test('a layout from the tray menu: on that screen only, and a tap at that moment presses nothing there', async (t) => {
  const h = await make(t), a = h.device({ screen: '1' });
  assert.equal(h.s.showLayout('1', 'two'), null);
  assert.deepEqual(h.shown(), ['two', 'home']);
  a.say({ type: 'press', event: 'H:X' });
  assert.deepEqual(h.pressed, []);
  assert.equal(h.s.showLayout('1', ''), null);
  assert.deepEqual(h.shown(), ['home', 'home']);
  for (const no of [['9', 'two'], ['1', 'deleted']]) assert.ok(h.s.showLayout(...no));
  assert.deepEqual(h.shown(), ['home', 'home']);
});
test('the button of the page that is there already: nothing changes, and the next press counts', async (t) => {
  const h = await make(t), a = h.device({ screen: '1' });
  for (const to of ['home', '']) { a.turn(to); a.say({ type: 'press', event: 'H:X' }); }
  assert.deepEqual([h.pressed, h.shown()[0]], [['H:X', 'H:X'], 'home']);
});
test('a double tap where the new page has a page button too: it stays on the new page', async (t) => {
  const h = await make(t), a = h.device({ screen: '1' });
  a.turn('two');
  assert.deepEqual(a.turn(''), []);
  assert.equal(h.shown()[0], 'two');
  let told = 0;
  h.screens.on('change', () => told++);
  for (let i = 0; i < 500; i++) a.turn(i % 2 ? 'two' : 'three');
  assert.equal(told, 0, 'and nobody can make the screens change all the time');
  h.later(); a.turn('');
  assert.equal(h.shown()[0], 'home');
});
test('a page stays while a display of the cockpit goes dark, and other screens change', async (t) => {
  const h = await make(t), a = h.device({ screen: '1' });
  h.layouts.save(layout('glass', { id: 'g', type: 'glass', x: 0, y: 0, w: 90, h: 90, options: { display: 'pfd' } }));
  const present = new Set(['pfd']);
  h.screens.hook.present = () => present;
  h.screens.registry.get = (id) => (id === 'pfd' ? { id, primary: true, tags: ['PFD'] } : null);
  h.screens.setAssignments([{ id: '1', name: '1', glassLayout: 'glass' }, { id: '2', name: '2', steam: 'home' }]);
  assert.equal(h.shown()[0], 'glass');
  a.turn('two');
  present.clear(); h.screens.update();
  assert.equal(h.shown()[0], 'two');
  present.add('pfd'); h.screens.update();
  assert.equal(h.shown()[0], 'two');
  h.screens.setAssignments([{ id: '1', name: 'other name', glassLayout: 'glass' }, { id: '2', name: '2', steam: 'three' }]);
  assert.equal(h.shown()[0], 'two', 'nobody chose anything else for this one');
  h.later(); a.turn('');
  assert.equal(h.shown()[0], 'glass');
});
test('a page goes away with another aircraft, another choice, the sim closed, or when its layout is deleted', async (t) => {
  const h = await make(t), a = h.device({ screen: '1' }), turned = () => { h.later(); a.turn('two'); assert.equal(h.shown()[0], 'two'); };
  turned(); h.sim.set({ aircraft: 'b' }); assert.equal(h.shown()[0], 'home');
  h.sim.set({ aircraft: 'a' }); assert.equal(h.shown()[0], 'home', 'and it does not come back');
  turned(); h.screens.setAssignments([{ id: '1', name: '1', steam: 'three' }, { id: '2', name: '2', steam: 'home' }]); assert.equal(h.shown()[0], 'three');
  // (The real sim's status keeps the last aircraft when it closes.)
  turned(); h.sim.set({ connected: false, inFlight: false }); assert.deepEqual(h.shown(), ['waiting', 'waiting']);
  h.later(); a.turn('two'); assert.equal(h.shown()[0], 'waiting', 'a press that comes just after it');
  h.sim.set({ connected: true, inFlight: true }); assert.equal(h.shown()[0], 'three');
  turned(); h.layouts.delete('two'); h.screens.update(); assert.equal(h.shown()[0], 'three');
});
test('a page button that cannot work says why', async (t) => {
  const h = await make(t), a = h.device({ screen: '1' });
  assert.match(a.turn('gone')[0], /not there any more/);
  assert.match(h.device({}).turn('two')[0], /not a screen/);
  assert.match(h.device({ screen: '9' }).turn('two')[0], /not one of the screens/);
  assert.match(h.device({ screen: '1', client: 'Layout editor' }).turn('two')[0], /on a screen/);
  assert.match(h.device({ screen: { toString: 1 } }).turn('two')[0], /not a screen/);
  const held = a.say({ type: 'hold', id: 'x', down: ['CC:PAGE:two'], up: ['H:X'] }).find((m) => m.type === 'pressRefused');
  assert.match(held.message, /When let go/);
  assert.deepEqual(h.shown(), ['home', 'home']);
});
test('a display app before this version: its screen is in the text for people', async (t) => {
  const h = await make(t);
  h.device({ shows: 'screen 2: Six-pack' }).turn('two');
  assert.deepEqual(h.shown(), ['home', 'two']);
  const b = h.device({ screen: '2' });
  h.later(); b.say({ type: 'shows', shows: 'layout Six-pack' });
  assert.match(b.turn('two')[0], /not a screen/, 'it changed to a layout of its own');
});

test('another aircraft: the screens get the layouts again only when a control on them changes', async (t) => {
  const h = await make(t), a = h.device({ screen: '1' }), sent = () => a.sent.filter((m) => m.type === 'layouts');
  const events = (m) => JSON.stringify(m.layouts.find((l) => l.id === 'home').gauges.find((g) => g.id === 'sw').options.def.areas);
  a.sent.length = 0;
  h.simValues.load('a', ['BEACON', 'MORE']); h.simValues.load('c', ['BEACON']);
  assert.equal(sent().length, 0, 'the same controls: nothing is told');
  h.simValues.load('b', []);
  assert.equal(sent().length, 1);
  assert.match(events(sent()[0]), /L:OTHER:1/);
  assert.doesNotMatch(events(sent()[0]), /BEACON/);
  h.simValues.load('b', []);
  assert.equal(sent().length, 1);
});

// ---- a gauge with other settings in other aircraft ----
const RPM = { var: 'rpm', label: 'RPM', min: 0, max: 3500, arcs: [{ from: 2100, to: 2700, color: 'green' }] };
const TORQUE = { var: 'torque', label: 'TORQUE', min: 0, max: 120, arcs: [{ from: 0, to: 100, color: 'green' }, { from: 100, to: 120, color: 'red' }] };
const gauge = (id, type, options) => ({ id, type, x: 0, y: 0, w: 90, h: 90, options });

test('a gauge has the settings of the loaded aircraft on the screens, else its own; the editor gets all of them', async (t) => {
  const h = await make(t), a = h.device({ screen: '1' }), told = () => a.sent.filter((m) => m.type === 'layouts');
  const dial = { ...RPM, also: [{ options: TORQUE, for: ['b', 'b2'] }, { options: { ...RPM, max: 3000 }, for: ['c'] }] };
  h.layouts.on('change', () => h.s.broadcastLayouts()); // (as index.mjs does)
  h.layouts.save(layout('panel', gauge('d', 'dial', dial), gauge('s', 'asi', {}))); // (no component on it)
  const now = () => h.s.layoutsMessage().layouts.find((l) => l.id === 'panel').gauges;
  assert.deepEqual(now(), [{ ...gauge('d', 'dial', RPM), own: dial }, gauge('s', 'asi', {})]);
  a.sent.length = 0;
  h.simValues.load('x', ['BEACON']);
  assert.equal(told().length, 0, 'the same settings: nothing is told');
  h.simValues.load('b', ['BEACON']);
  assert.equal(told().length, 1);
  assert.deepEqual(told()[0].layouts.find((l) => l.id === 'panel').gauges[0], { ...gauge('d', 'dial', TORQUE), own: dial });
  h.simValues.load('b', ['BEACON', 'MORE']);
  assert.equal(told().length, 1);
  h.simValues.load('c', ['BEACON']);
  assert.equal(now()[0].options.max, 3000);
  h.simValues.load(null, []);
  assert.deepEqual(now()[0].options, RPM);
  assert.deepEqual(h.layouts.list().find((l) => l.id === 'panel').gauges[0].options, dial, 'what is saved stays as it is');
});
test('a component with other controls is not taken for a gauge with other settings', () => {
  const one = item('sw', 'rocker-switch', {}, { also: [{ values: { control: 'L:X' } }, { values: { control: 'L:Y' }, for: ['b'] }] });
  for (const aircraft of ['a', 'b', null]) assert.deepEqual([C.gaugeSet(one, aircraft), C.gaugeIn(one, aircraft)], [0, one.options]);
  const dial = gauge('d', 'dial', { ...RPM, also: [{ options: TORQUE, for: ['b'] }, { options: RPM, for: ['b', 'c'] }] });
  assert.deepEqual(['a', 'b', 'c', null].map((a) => C.gaugeSet(dial, a)), [0, 1, 2, 0], 'the first that is for it');
  assert.deepEqual([C.gaugeIn(dial, 'a'), C.gaugeIn(dial, 'b'), C.gaugeIn({ type: 'heading' }, 'b')], [RPM, TORQUE, undefined]);
});
test('settings for other aircraft are saved and checked like its own; what the screens got is not saved', (t) => {
  const dir = scratch(t), store = new LayoutStore(dir), one = { options: TORQUE, for: ['b'] };
  const saved = (options, more) => { store.save(layout('l', { ...gauge('d', 'dial', options), ...more })); return new LayoutStore(dir).list().find((l) => l.id === 'l').gauges[0]; };
  assert.deepEqual(saved(RPM), gauge('d', 'dial', RPM));
  assert.deepEqual(saved({ ...RPM, also: [one] }, { own: RPM }), gauge('d', 'dial', { ...RPM, also: [one] }));
  // For no aircraft: nothing could ever use it. Others inside others: no.
  assert.deepEqual(saved({ ...RPM, also: [null, 5, { options: TORQUE }, { options: TORQUE, for: [' ', 7] }] }).options, RPM);
  assert.deepEqual(saved({ ...RPM, also: [{ options: { ...TORQUE, also: [one], max: 'x', bad: { a: 1 } }, for: ['b', 'b', ' c '], more: 1 }] }).options.also, [{ options: { var: 'torque', label: 'TORQUE', min: 0, arcs: TORQUE.arcs }, for: ['b', 'c'] }]);
  assert.deepEqual(saved({ also: [{ for: ['b'] }] }).options, { also: [{ options: {}, for: ['b'] }] });
  for (const also of ['x', 5, {}, []]) assert.deepEqual(saved({ ...RPM, also }).options, RPM);
  assert.equal(saved({ ...RPM, also: Array.from({ length: 20 }, (_x, i) => ({ options: RPM, for: [`n${i}`] })) }).options.also.length, MAX_ALSO);
});
test('a file changed by hand: a layout with damaged settings for other aircraft is left out, the others stay', (t) => {
  for (const also of ['x', {}, [null], [{ options: TORQUE }], [{ for: ['b'] }], [{ options: TORQUE, for: 'b' }]]) {
    const dir = scratch(t);
    fs.writeFileSync(path.join(dir, 'layouts.json'), JSON.stringify({ layouts: [layout('bad', gauge('d', 'dial', { ...RPM, also })), layout('good', gauge('d', 'dial', { ...RPM, also: [{ options: TORQUE, for: ['b'] }] }))] }));
    const list = new LayoutStore(dir).list(), store = new ComponentStore(dir);
    store.setCockpit({ aircraft: 'b' });
    assert.deepEqual([list.some((l) => l.id === 'bad'), store.expand(list).find((l) => l.id === 'good').gauges[0].options], [false, TORQUE], JSON.stringify(also));
  }
});
test('a file with a layout has the settings for other aircraft too', (t) => {
  const from = scratch(t), to = scratch(t), l = layout('panel', gauge('d', 'dial', { ...RPM, also: [{ options: TORQUE, for: ['b'] }] })), there = new LayoutStore(to);
  new ComponentStore(to).importFile(JSON.parse(JSON.stringify(new ComponentStore(from).exportFile({ layouts: [new LayoutStore(from).validate(l)] }))), there);
  assert.deepEqual(there.list().find((x) => x.id === 'panel').gauges, l.gauges);
});

// ---- saved, renamed, taken elsewhere ----
test('what is for other aircraft is saved and checked; a layout without it is saved as before', (t) => {
  const dir = scratch(t), store = new LayoutStore(dir);
  const plain = item('p', 'rocker-switch', { control: 'B:X' }), names = Array.from({ length: 70 }, (_x, i) => `n${i}`);
  store.save(layout('l', plain, item('q', 'rocker-switch', {}, { also: [{ values: { control: 'L:Y', 'BAD NAME': 'x', on: 2 }, for: ['b', 'b', ' ', 5, ...names], other: 1 }, null, ...Array(20).fill({ values: {} })], for: 'x' })));
  const [p, q] = new LayoutStore(dir).list().find((l) => l.id === 'l').gauges.map((g) => g.options);
  assert.deepEqual(p, plain.options);
  assert.equal(q.also.length, MAX_ALSO);
  assert.deepEqual(q.also[0].values, { control: 'L:Y', on: '2' });
  assert.deepEqual([q.also[0].for.length, q.also[0].for[0], q.also[0].for[1], q.also[1], 'for' in q], [64, 'b', 'n0', { values: {} }, false]);
});
test('a setting that gets another name keeps its values for other aircraft', async (t) => {
  const h = await make(t), sw = { id: 'sw', name: 'sw', width: 90, height: 90, fields: [{ id: 'ctl', name: 'C', kind: 'control', value: 'L:D' }], parts: [], areas: [{ type: 'press', x: 0, y: 0, w: 9, h: 9, events: ['$ctl:!'] }] };
  h.components.save(sw);
  h.layouts.save(layout('mine', item('a', 'sw', { ctl: 'L:1' }, { also: [{ values: { ctl: 'L:2' }, for: ['b'] }] })));
  const editor = h.device({ client: 'Layout editor' });
  editor.c.local = true;
  const answer = editor.say({ type: 'saveComponent', component: { ...sw, fields: [{ ...sw.fields[0], id: 'taxi' }], areas: [{ ...sw.areas[0], events: ['$taxi:!'] }] }, renamed: { ctl: 'taxi' } });
  assert.deepEqual(answer.filter((m) => m.type === 'error'), []);
  const { values, also } = h.layouts.list().find((l) => l.id === 'mine').gauges[0].options;
  assert.deepEqual([values, also], [{ taxi: 'L:1' }, [{ values: { taxi: 'L:2' }, for: ['b'] }]]);
});
test('a file with a layout has the pages its buttons go to, and elsewhere the buttons go to those', async (t) => {
  const from = await make(t), all = from.layouts.list(), home = all.filter((l) => l.id === 'home');
  const file = JSON.parse(JSON.stringify(from.components.exportFile({ layouts: from.components.withTheirPages(home, all) })));
  assert.deepEqual(file.layouts.map((l) => l.id), ['home', 'two', 'three']);
  // Here "two" is something else already: the imported one gets another id.
  const dir = scratch(t), layouts = new LayoutStore(dir), components = new ComponentStore(dir);
  layouts.save({ ...layout('two'), width: 640 });
  const put = components.importFile(file, layouts).layouts, at = (id) => layouts.list().find((l) => l.id === id);
  assert.notEqual(put[1], 'two');
  assert.equal(at(put[0]).gauges.find((g) => g.id === 'to2').options.values.page, put[1]);
  assert.equal(at(put[1]).gauges.find((g) => g.id === 'to3').options.values.page, put[2]);
  assert.deepEqual(at(put[0]).gauges.find((g) => g.id === 'sw').options.also, home[0].gauges.find((g) => g.id === 'sw').options.also);
  assert.equal(at('two').width, 640);
});
test('the same file again adds nothing', async (t) => {
  const from = await make(t), all = from.layouts.list(), file = JSON.parse(JSON.stringify(from.components.exportFile({ layouts: from.components.withTheirPages(all.filter((l) => l.id === 'home'), all) })));
  const dir = scratch(t), layouts = new LayoutStore(dir), components = new ComponentStore(dir);
  assert.equal(components.importFile(file, layouts).added, 3);
  assert.equal(components.importFile(file, layouts).added, 0);
});
test('a page written out in an event, in a button of a layout or in a component, goes with the file too', async (t) => {
  const { layouts, components } = await make(t), typed = { id: 'typed', name: 'typed', width: 90, height: 90, fields: [], parts: [], areas: [{ type: 'press', x: 0, y: 0, w: 9, h: 9, events: ['CC:PAGE:three'] }] };
  components.save(typed);
  layouts.save(layout('x', { id: 'b', type: 'button', x: 0, y: 0, w: 90, h: 90, options: { label: 'P', event: 'CC:PAGE:two' } }, item('c', 'typed')));
  const all = layouts.list(), file = JSON.parse(JSON.stringify(components.exportFile({ layouts: components.withTheirPages(all.filter((l) => l.id === 'x'), all) })));
  assert.deepEqual(file.layouts.map((l) => l.id), ['x', 'two', 'three']);
  const dir = scratch(t), there = new LayoutStore(dir), parts = new ComponentStore(dir);
  there.saveAll([{ ...layout('two'), width: 640 }, { ...layout('three'), width: 640 }]);
  const put = parts.importFile(file, there), x = there.list().find((l) => l.id === put.layouts[0]);
  assert.equal(x.gauges[0].options.event, `CC:PAGE:${put.layouts[1]}`);
  assert.deepEqual(parts.get('typed').areas[0].events, [`CC:PAGE:${put.layouts[2]}`]);
  assert.ok(put.layouts[1] !== 'two' && put.layouts[2] !== 'three');
});
test('two pages that go to each other: the file has each once', async (t) => {
  const { layouts, components } = await make(t);
  layouts.saveAll([layout('x', item('a', 'page-button', { page: 'y' })), layout('y', item('a', 'page-button', { page: 'x' }))]);
  assert.deepEqual(components.withTheirPages(layouts.list().filter((l) => l.id === 'x'), layouts.list()).map((l) => l.id), ['x', 'y']);
});
test('a page button is lit on its own page and asks the sim for nothing', async (t) => {
  const { components } = await make(t), def = (id) => components.drawnAs({ component: 'page-button', values: { page: 'two' } }, { id }).def;
  assert.deepEqual(C.formulas(def('two')), []);
  assert.notDeepEqual(def('two'), def('home'));
});
test('controls and page buttons on a panel: saved, and right in each aircraft and on each layout', (t) => {
  const dir = scratch(t), store = new ComponentStore(dir), of = (id, value) => ({ id, name: id, kind: id === 'page' ? 'layout' : 'control', value });
  const group = (field, more) => ({ type: 'group', x: 0, y: 0, w: 40, h: 40, width: 40, height: 40, fields: [field], parts: [{ type: 'text', x: 0, y: 0, w: 9, h: 9, text: field.id === 'page' ? '$page_here' : '$control' }], areas: [{ type: 'press', x: 0, y: 0, w: 9, h: 9, events: [field.id === 'page' ? 'CC:PAGE:$page' : '$control:1'] }], ...more });
  store.save({ id: 'panel', name: 'panel', width: 100, height: 100, fields: [], areas: [], parts: [group(of('control', 'B:ONE'), { also: [{ values: { control: 'L:TWO' }, for: ['b'] }], for: ['a'] }), group(of('page', 'two'))] });
  const again = new ComponentStore(dir), saved = again.get('panel').parts;
  assert.deepEqual([saved[0].also, saved[0].for, 'also' in saved[1]], [[{ values: { control: 'L:TWO' }, for: ['b'] }], ['a'], false]);
  const drawn = (id) => JSON.stringify(again.drawnAs({ component: 'panel', values: {} }, { id }).def);
  assert.match(drawn('one'), /B:ONE:1/);
  assert.match(drawn('one'), /"text":"0"/);
  assert.match(drawn('two'), /"text":"1"/);
  again.setCockpit({ aircraft: 'b', controls: new Set(), all: true });
  assert.match(drawn('one'), /L:TWO:1/);
  assert.doesNotMatch(drawn('one'), /B:ONE/);
});
