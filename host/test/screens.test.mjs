// What each screen shows (host/src/screens.mjs): glass displays, steam layouts, Automatic, per-aircraft
// choices, waiting. The sim, the hook and the display registry are small fakes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Screens } from '../src/screens.mjs';
import { SimMonitor } from '../src/sim.mjs';

class FakeSim extends EventEmitter {
  constructor(s = {}) {
    super();
    this.s = { connected: true, inFlight: true, aircraft: 'test_c172', title: 'Test 172', liveForSec: 0, ...s };
  }
  status() {
    return this.s;
  }
  set(s) {
    Object.assign(this.s, s);
    this.emit('status');
  }
}
class FakeHook extends EventEmitter {
  constructor(ids = []) {
    super();
    this.ids = new Set(ids);
  }
  present() {
    return this.ids;
  }
}
class FakeRegistry extends EventEmitter {
  constructor(displays) {
    super();
    this.d = displays;
  }
  get(id) {
    return this.d.find((x) => x.id === id) ?? null;
  }
  byKey() {
    return null;
  }
  all() {
    return this.d;
  }
}
const REGISTRY = [
  { id: 'pfd', primary: true, tags: ['PFD'] },
  { id: 'mfd', primary: true, tags: ['MFD'] },
  { id: 'gps', primary: false, tags: ['GPS'] },
];

// A Screens with its own scratch data folder; closed after the test.
function make(t, { screens, sim = new FakeSim(), present = [], saved = null, screenMode = 'auto', layoutDisplays }) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-screens-'));
  if (saved) fs.writeFileSync(path.join(dataDir, 'screens.json'), JSON.stringify(saved));
  const cfg = { dataDir, screens, steamAfterSec: 30, screenMode };
  const sc = new Screens({ cfg, sim, hook: new FakeHook(present), registry: new FakeRegistry(REGISTRY), layoutDisplays });
  t.after(() => {
    sc.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  return { sc, sim, dataDir };
}
const shows = (sc) => Object.fromEntries(sc.list().map((s) => [s.id, s.show.kind === 'waiting' ? 'waiting' : `${s.show.kind}:${s.show.id}`]));
const TWO = [
  { id: '1', name: 'Left', glass: 'pfd', steam: 'six' },
  { id: '2', name: 'Right', glass: 'mfd', steam: 'engine' },
];

test('glass cockpit: each screen shows its assigned display', (t) => {
  const { sc } = make(t, { screens: TWO, present: ['pfd', 'mfd'] });
  assert.equal(sc.mode, 'glass');
  assert.deepEqual(shows(sc), { 1: 'display:pfd', 2: 'display:mfd' });
});

test('the sim closed: every screen waits (no last picture left standing), glass and steam alike', (t) => {
  const { sc, sim } = make(t, { screens: TWO, present: ['pfd', 'mfd'] });
  assert.equal(sc.mode, 'glass');
  sim.set({ connected: false, inFlight: false });
  assert.equal(sc.mode, 'waiting');
  assert.deepEqual(shows(sc), { 1: 'waiting', 2: 'waiting' });

  const steam = make(t, { screens: TWO, present: [], sim: new FakeSim({ liveForSec: 60 }) });
  assert.equal(steam.sc.mode, 'steam');
  steam.sim.set({ connected: false, inFlight: false });
  assert.deepEqual(shows(steam.sc), { 1: 'waiting', 2: 'waiting' });
});

test('Automatic: screens without a display take the primary ones, PFD first', (t) => {
  const { sc } = make(t, { screens: [{ id: '1', steam: 'six' }, { id: '2', steam: 'engine' }, { id: '3', steam: 'radios' }], present: ['mfd', 'pfd', 'gps'] });
  // GPS is not primary: screen 3 keeps its layout.
  assert.deepEqual(shows(sc), { 1: 'display:pfd', 2: 'display:mfd', 3: 'layout:radios' });
});

test('steam: nothing reported, flight live long enough -> layouts; before that: waiting', (t) => {
  const { sc, sim } = make(t, { screens: TWO, present: [] });
  assert.deepEqual(shows(sc), { 1: 'waiting', 2: 'waiting' });
  sim.set({ liveForSec: 31 });
  assert.equal(sc.mode, 'steam');
  assert.deepEqual(shows(sc), { 1: 'layout:six', 2: 'layout:engine' });
});

test('an assigned display the cockpit has shows in a steam cockpit too', (t) => {
  const { sc } = make(t, { screens: [{ id: '1', glass: 'gps', steam: 'six' }, { id: '2', steam: 'engine' }], present: ['gps'], sim: new FakeSim({ liveForSec: 60 }) });
  assert.deepEqual(shows(sc), { 1: 'display:gps', 2: 'layout:engine' });
});

test('per-aircraft choice wins, and Automatic does not hand its display out again', (t) => {
  const auto = [{ id: '1', steam: 'six' }, { id: '2', steam: 'engine' }];
  const saved = { screens: auto, aircraft: { test_c172: { 1: { kind: 'display', id: 'mfd' } } } };
  const { sc } = make(t, { screens: auto, present: ['pfd', 'mfd'], saved });
  const list = sc.list();
  assert.deepEqual(shows(sc), { 1: 'display:mfd', 2: 'display:pfd' });
  assert.equal(list[0].custom, true);
  assert.equal(list[1].custom, false);
});

test('a display set for all aircraft stays, even if an aircraft choice shows it too', (t) => {
  const saved = { screens: TWO, aircraft: { test_c172: { 1: { kind: 'display', id: 'mfd' } } } };
  const { sc } = make(t, { screens: TWO, present: ['pfd', 'mfd'], saved });
  assert.deepEqual(shows(sc), { 1: 'display:mfd', 2: 'display:mfd' });
});

// Which displays are on a layout: 'both' has two, 'gauges' none; any other layout is gone.
const layoutDisplays = (id) => ({ both: ['pfd', 'mfd'], gauges: [] })[id] ?? null;

test('a layout for glass cockpits: shown when the cockpit has one of its displays, and Automatic goes to the other screens', (t) => {
  const screens = [{ id: '1', glassLayout: 'both', steam: 'six' }, { id: '2', steam: 'engine' }];
  const { sc, sim } = make(t, { screens, present: ['pfd'], layoutDisplays });
  assert.deepEqual(shows(sc), { 1: 'layout:both', 2: 'display:pfd' });
  assert.equal(sc.list()[0].custom, false, 'not a choice for this aircraft');
  assert.equal(sc.list()[0].glassLayout, 'both');
  // Its pages close and open again: as with a single display.
  sc.hook.ids = new Set();
  sim.set({});
  assert.equal(shows(sc)[1], 'layout:six');
  sc.hook.ids = new Set(['pfd']);
  sim.set({});
  assert.equal(shows(sc)[1], 'layout:both');
  // A glass cockpit with none of its displays: its own ones, as without a layout.
  sc.hook.ids = new Set(['gps']);
  sc.registry.d = [...REGISTRY.slice(0, 2), { id: 'gps', primary: true, tags: ['GPS'] }];
  sim.set({ aircraft: 'test_airbus' });
  assert.equal(sc.mode, 'glass');
  assert.deepEqual(shows(sc), { 1: 'display:gps', 2: 'layout:engine' });
});

test('a layout for glass cockpits: never stays in the next aircraft', (t) => {
  const screens = [{ id: '1', glassLayout: 'both', steam: 'six' }];
  for (const screenMode of ['auto', 'glass']) {
    const { sc, sim } = make(t, { screens, present: ['pfd'], layoutDisplays, screenMode });
    sc.registry.d = [...REGISTRY.slice(0, 2), { id: 'eicas', primary: true, tags: ['EICAS'] }];
    assert.equal(shows(sc)[1], 'layout:both');
    sim.set({ aircraft: 'test_airbus' }); // the pages of the one before are still open
    sc.hook.ids = new Set(['eicas']);
    sim.set({});
    assert.equal(shows(sc)[1], 'display:eicas', screenMode);
    sc.hook.ids = new Set();
    sim.set({ aircraft: 'test_c172' });
    assert.notEqual(shows(sc)[1], 'layout:both', `${screenMode}: not before its displays are there`);
  }
});

test('from a glass cockpit to a steam one, its pages closing late: the steam layout, as with a single display', (t) => {
  const { sc, sim } = make(t, { screens: [{ id: '1', glassLayout: 'both', steam: 'six' }, { id: '2', glass: 'pfd', steam: 'six' }], present: ['pfd'], layoutDisplays });
  sim.set({ aircraft: 'test_steam', liveForSec: 1 });
  sc.hook.ids = new Set();
  sim.set({ liveForSec: 60 });
  assert.deepEqual(shows(sc), { 1: 'layout:six', 2: 'layout:six' });
});

test('a layout for glass cockpits leaves the other displays for the other screens', (t) => {
  const displays = (id) => ({ left: ['pfd'], both: ['pfd', 'mfd'] })[id] ?? null, at = (glassLayout) => shows(make(t, { screens: [{ id: '1', glassLayout }, { id: '2', steam: 'six' }], present: ['pfd', 'mfd'], layoutDisplays: displays }).sc);
  assert.deepEqual(at('left'), { 1: 'layout:left', 2: 'display:mfd' });
  assert.deepEqual(at('both'), { 1: 'layout:both', 2: 'display:pfd' }, 'none is left: better the same than a steam layout');
});

test('a layout for glass cockpits: not in a steam cockpit, not over a choice for the aircraft, and not once it is deleted', (t) => {
  const screens = [{ id: '1', glassLayout: 'both', steam: 'six' }], choice = { test_c172: { 1: { kind: 'display', id: 'mfd' } } };
  assert.deepEqual(shows(make(t, { screens, sim: new FakeSim({ liveForSec: 60 }), layoutDisplays }).sc), { 1: 'layout:six' });
  assert.deepEqual(shows(make(t, { screens, present: ['pfd', 'mfd'], saved: { screens, aircraft: choice }, layoutDisplays }).sc), { 1: 'display:mfd' });
  assert.deepEqual(shows(make(t, { screens: [{ ...screens[0], glassLayout: 'gone' }], present: ['pfd'], layoutDisplays }).sc), { 1: 'display:pfd' });
  assert.deepEqual(shows(make(t, { screens: [{ ...screens[0], glassLayout: 'gauges' }], present: ['pfd'], layoutDisplays }).sc), { 1: 'layout:gauges' }, 'no display on it: for every glass cockpit');
});

test('another aircraft: waiting until it is decided again', (t) => {
  const { sc, sim } = make(t, { screens: TWO, present: [], sim: new FakeSim({ liveForSec: 60 }) });
  assert.equal(sc.mode, 'steam');
  sim.set({ aircraft: 'test_other', liveForSec: 2 });
  assert.deepEqual(shows(sc), { 1: 'waiting', 2: 'waiting' });
});

test('setAssignments: checks ids, saves, and is read back', (t) => {
  const { sc, dataDir, sim } = make(t, { screens: TWO });
  assert.throws(() => sc.setAssignments([{ id: '1' }, { id: '1' }]), /unique/);
  assert.throws(() => sc.setAssignments([{ id: 'bad id!' }]), /must be/);
  assert.throws(() => sc.setAssignments([]), /1 to 16/);
  sc.setAssignments([{ id: 'a', name: 'Only', steam: 'six', local: { monitor: 1, area: 'left' } }], { test_c172: { a: { kind: 'layout', id: 'x' }, gone: { kind: 'layout', id: 'y' } } });
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'screens.json'), 'utf8'));
  assert.deepEqual(saved.screens, [{ id: 'a', name: 'Only', glass: null, glassLayout: null, steam: 'six', local: { monitor: 1, area: 'left', fit: 'contain' } }]);
  assert.deepEqual(saved.aircraft, { test_c172: { a: { kind: 'layout', id: 'x' } } }); // unknown screen dropped
  const again = new Screens({ cfg: { dataDir, screens: TWO, steamAfterSec: 30, screenMode: 'auto' }, sim, hook: new FakeHook(), registry: new FakeRegistry(REGISTRY) });
  t.after(() => again.close());
  assert.deepEqual(again.list().map((s) => s.id), ['a']);
});

// A screens.json with a choice for one aircraft, that another program has open until unlock().
function inUse(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-screens-')), file = path.join(dataDir, 'screens.json'), read = fs.readFileSync;
  const mine = JSON.stringify({ screens: [{ id: 'a', name: 'Mine', steam: 'six' }, { id: 'b', name: 'Too', steam: 'six' }, { id: 'c', name: 'Three', steam: 'six' }], aircraft: { test_c172: { a: { kind: 'layout', id: 'x' } } } });
  fs.writeFileSync(file, mine);
  let locked = true;
  t.mock.method(fs, 'readFileSync', (f, ...a) => { if (f === file && locked) throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' }); return read(f, ...a); });
  const sc = new Screens({ cfg: { dataDir, screens: TWO, steamAfterSec: 30, screenMode: 'auto' }, sim: new FakeSim(), hook: new FakeHook(), registry: new FakeRegistry(REGISTRY) });
  t.after(() => { sc.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  return { sc, dataDir, mine, onDisk: () => read(file, 'utf8'), unlock: () => { locked = false; } };
}
const ids = (sc) => sc.list().map((s) => s.id);

test('a screens.json that another program has open is never written over', (t) => {
  const { sc, dataDir, mine, onDisk, unlock } = inUse(t), change = () => sc.setAssignments([{ id: 'a', name: 'New', steam: 'six' }]);
  assert.deepEqual([ids(sc), sc.extra().held], [['1', '2'], true], 'the default screens meanwhile');
  assert.throws(change, /another program is using screens\.json/);
  assert.equal(onDisk(), mine);
  unlock();
  assert.throws(change, /look at what is there/); // made on the default screens: refused once
  assert.deepEqual([ids(sc), sc.extra().held, onDisk()], [['a', 'b', 'c'], false, mine]);
  change();
  assert.deepEqual([ids(sc), JSON.parse(onDisk()).screens[0].name], [['a'], 'New']);
  assert.deepEqual(fs.readdirSync(dataDir).filter((f) => f.startsWith('screens')), ['screens.json'], 'nothing had to be set aside');
});

test('a list that was made from the default screens is refused also after screens.json can be read; one of their own is not', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { sc, mine, onDisk, unlock } = inUse(t), list = [{ id: 'a', name: 'New', steam: 'six' }];
  unlock();
  t.mock.timers.tick(1000);
  const told = [];
  sc.on('change', (l) => told.push(l.map((s) => s.id).join()));
  assert.throws(() => sc.setAssignments(list, {}, true), /look at what is there/);
  assert.deepEqual([onDisk(), told], [mine, ['a,b,c']], 'and the window that sent it gets what is there');
  const other = inUse(t);
  other.unlock();
  other.sc.setAssignments(list, {}, false); // from before CockpitCast started again
  assert.deepEqual(ids(other.sc), ['a']);
});

test('people see their own screens as soon as screens.json can be read', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { sc, unlock } = inUse(t), told = [];
  sc.on('change', (list) => told.push(list.map((s) => s.id).join()));
  t.mock.timers.tick(3000);
  assert.deepEqual(told, [], 'nothing new while it is in use');
  unlock();
  t.mock.timers.tick(3000);
  assert.deepEqual(told, ['a,b,c'], 'told once');
  assert.deepEqual(sc.perAircraft, { test_c172: { a: { kind: 'layout', id: 'x' } } });
});

test('a damaged screens.json is kept under another name; one that cannot be set aside is not written over', (t) => {
  for (const text of ['{"screens": [', 'null', JSON.stringify({ screens: [{ id: 'bad id!' }] })]) {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-screens-')), file = path.join(dataDir, 'screens.json');
    fs.writeFileSync(file, text);
    const open = () => { const sc = new Screens({ cfg: { dataDir, screens: TWO, steamAfterSec: 30, screenMode: 'auto' }, sim: new FakeSim(), hook: new FakeHook(), registry: new FakeRegistry(REGISTRY) }); sc.close(); return sc; };
    t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
    const stuck = t.mock.method(fs, 'renameSync', () => { throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); });
    assert.throws(() => open().setAssignments([{ id: 'a' }]), /nothing can be saved/);
    assert.equal(fs.readFileSync(file, 'utf8'), text);
    stuck.mock.restore();
    const sc = open();
    assert.deepEqual([ids(sc), sc.extra().held], [['1', '2'], false]);
    sc.setAssignments([{ id: 'a' }]);
    const kept = fs.readdirSync(dataDir).filter((f) => f.startsWith('screens.unreadable-'));
    assert.deepEqual(kept.map((f) => fs.readFileSync(path.join(dataDir, f), 'utf8')), [text]);
  }
});

test('screens that could not be written do not count, and the file stays whole', (t) => {
  const { sc, dataDir } = make(t, { screens: TWO, saved: { screens: TWO } }), file = path.join(dataDir, 'screens.json'), before = fs.readFileSync(file, 'utf8');
  const write = fs.writeFileSync;
  const full = t.mock.method(fs, 'writeFileSync', (f, text, ...a) => { write(f, String(text).slice(0, 9), ...a); throw new Error('ENOSPC'); });
  assert.throws(() => sc.setAssignments([{ id: 'a' }], {}), /ENOSPC/);
  assert.deepEqual([ids(sc), fs.readFileSync(file, 'utf8')], [['1', '2'], before]);
  full.mock.restore();
  t.mock.method(fs, 'renameSync', () => { throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); });
  assert.throws(() => sc.setAssignments([{ id: 'a' }], {}), /screens\.json cannot be written/);
  assert.deepEqual([ids(sc), fs.readFileSync(file, 'utf8')], [['1', '2'], before]);
});

test('where a layout is used: for all aircraft, for glass cockpits, and for one aircraft', (t) => {
  const screens = [{ id: '1', steam: 'six' }, { id: '2', glassLayout: 'bezel', steam: 'six' }];
  const aircraft = { tbm930: { 1: { kind: 'layout', id: 'bezel' }, 2: { kind: 'layout', id: 'bezel' } }, c172: { 1: { kind: 'layout', id: 'bezel' }, 2: { kind: 'display', id: 'six' } } };
  const { sc } = make(t, { screens, saved: { screens, aircraft }, sim: new FakeSim({ aircraft: 'tbm930', title: 'TBM 930' }) });
  assert.deepEqual(sc.usesOf('six'), ['screen 1', 'screen 2']);
  assert.deepEqual(sc.usesOf('bezel'), ['screen 1 (TBM 930, c172)', 'screen 2', 'screen 2 (TBM 930)'], 'each place where it must be changed');
  assert.deepEqual(sc.usesOf('other'), []);
});

// Versions before 0.6.0-beta.5 could keep the title of the aircraft that was loaded next, in aircraft-names.json.
test('names of aircraft that an old version kept are not used', (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-names-')), sim = new FakeSim({ aircraft: 'asobo_b737max', title: '737 MAX' });
  fs.writeFileSync(path.join(dataDir, 'aircraft-names.json'), JSON.stringify({ asobo_b737max: '747-8i', asobo_cj4: 'VL3' }));
  const open = () => { const sc = new Screens({ cfg: { dataDir, screens: TWO, steamAfterSec: 30, screenMode: 'auto' }, sim, hook: new FakeHook(), registry: new FakeRegistry(REGISTRY) }); sc.close(); return sc.names; };
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  assert.deepEqual(open(), { asobo_b737max: '737 MAX' });
  sim.s = {};
  assert.deepEqual(open(), { asobo_b737max: '737 MAX' }, 'and the new ones are remembered');
});

test('knob settings for local screens: checked and remembered', async (t) => {
  const { LocalScreens, KNOB_DEFAULTS } = await import('../src/localScreens.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-local-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const screens = Object.assign(new EventEmitter(), { list: () => [] });
  const make = () => new LocalScreens({ cfg: { dataDir: dir, port: 0 }, screens, captureConfig: { setLocal() {} } });
  const a = make();
  assert.deepEqual(a.knobs, KNOB_DEFAULTS);
  a.update = () => {};
  a.setKnobs({ holdSeconds: 0, tapDeselects: false });
  a.setKnobs({ holdSeconds: 7, dragAnywhere: 'yes' }); // not a choice, not a boolean: unchanged
  assert.deepEqual(a.knobs, { holdSeconds: 0, dragAnywhere: true, tapDeselects: false });
  assert.deepEqual(make().knobs, { holdSeconds: 0, dragAnywhere: true, tapDeselects: false }, 'remembered');
});

// As recorded in MSFS 2024: the title of the next aircraft comes 3 to 7 seconds before its file name.
function titles(t) {
  const sim = new SimMonitor(), o = { sim, title: 'Cessna' };
  sim.handle = { requestDataOnSimObject: () => sim.onTitle(o.title), requestSystemState: () => {} };
  sim.values.aircraftChanged = () => {};
  sim.set({ connected: true });
  return Object.assign(o, { sc: make(t, { screens: TWO, sim }).sc, flight: (on) => sim.setInFlight(on), loaded: (name) => { sim.loaded = true; sim.setAircraft(name); },
    /// Another aircraft, as the sim does it.
    next(name, title) { o.flight(false); o.title = title; o.flight(true); o.loaded(name); } });
}
test('the names of the aircraft are right when CockpitCast runs before the first flight, or starts while one loads', (t) => {
  const first = titles(t);
  first.next('c172', 'Cessna');
  assert.deepEqual([first.sc.names, first.sim.status().title], [{ c172: 'Cessna' }, 'Cessna']);
  first.next('tbm930', 'TBM'); first.next('sf50', 'Vision Jet');
  assert.deepEqual(first.sc.names, { c172: 'Cessna', tbm930: 'TBM', sf50: 'Vision Jet' });

  const running = titles(t);
  running.flight(true); running.sim.setAircraft('c172'); // (asked, no event)
  running.next('tbm930', 'TBM');
  assert.deepEqual(running.sc.names, { c172: 'Cessna', tbm930: 'TBM' });

  // While the TBM loads: the sim still answers with the file of the Cessna. That name is right after its next load.
  const loading = titles(t);
  loading.title = 'TBM'; loading.flight(true); loading.sim.setAircraft('c172'); loading.loaded('tbm930');
  assert.equal(loading.sc.names.tbm930, 'TBM');
  loading.next('c172', 'Cessna'); loading.next('tbm930', 'TBM');
  assert.deepEqual(loading.sc.names, { c172: 'Cessna', tbm930: 'TBM' });
});
test('the names are right too when the file name comes first, while no flight runs, and the title with the flight', (t) => {
  const o = titles(t), next = (name, title) => { o.flight(false); o.loaded(name); o.title = title; o.flight(true); };
  next('c172', 'Cessna'); next('c172', 'Cessna red'); next('tbm930', 'TBM'); next('sf50', 'Vision Jet');
  assert.deepEqual(o.sc.names, { c172: 'Cessna red', tbm930: 'TBM', sf50: 'Vision Jet' });
});
test('the name of an aircraft is its own title, not the one of the aircraft that is loaded next', (t) => {
  const o = titles(t), { sim, sc, loaded, flight } = o;
  loaded('c172'); flight(true);
  assert.deepEqual(sc.names, { c172: 'Cessna' });
  // The title first.
  flight(false); o.title = 'TBM'; flight(true); sim.setAircraft('c172'); // (asked at the start of the flight: still the old file)
  assert.deepEqual([sc.names, sim.status().title], [{ c172: 'Cessna' }, 'Cessna']);
  loaded('tbm930');
  assert.deepEqual([sc.names, sim.status().title], [{ c172: 'Cessna', tbm930: 'TBM' }, 'TBM']);
  // The same aircraft again, then in other colours, then another one.
  flight(false); flight(true); loaded('tbm930');
  flight(false); o.title = 'TBM blue'; flight(true); loaded('tbm930');
  assert.equal(sc.names.tbm930, 'TBM blue');
  flight(false); o.title = 'Cessna'; flight(true); loaded('c172');
  assert.deepEqual(sc.names, { c172: 'Cessna', tbm930: 'TBM blue' });
  // The file name first, the title only when the flight starts.
  flight(false); loaded('sf50');
  assert.deepEqual([sc.names.sf50, sim.status().title], [undefined, null]);
  o.title = 'Vision Jet'; flight(true);
  assert.deepEqual(sc.names, { c172: 'Cessna', tbm930: 'TBM blue', sf50: 'Vision Jet' });
  // The sim closed, and started again with another aircraft.
  sim.set({ connected: false, inFlight: false }); o.title = 'Cessna'; sim.set({ connected: true }); flight(true);
  assert.equal(sc.names.sf50, 'Vision Jet');
  loaded('c172');
  assert.deepEqual([sc.names, sim.status().title], [{ c172: 'Cessna', tbm930: 'TBM blue', sf50: 'Vision Jet' }, 'Cessna']);
});

test('for the tray menu: what each screen shows normally, and the layouts it can show instead', (t) => {
  const on = { six: [], left: ['pfd'], gps: ['gps'] }, layouts = [{ id: 'six', name: 'Six-pack' }, { id: 'left', name: 'Left' }, { id: 'gps', name: 'Only GPS' }];
  const { sc, sim } = make(t, { screens: [{ id: '1', name: 'A', glass: 'pfd', steam: 'six' }, { id: '2', name: 'B', glassLayout: 'left', steam: 'six' }], present: ['pfd'], layoutDisplays: (id) => on[id] ?? null });
  const look = () => sc.choices(layouts, (id) => id.toUpperCase()).map((s) => [s.normal, s.page, s.layouts.filter((l) => l.fits).map((l) => l.id), s.layouts.filter((l) => !l.fits).map((l) => l.id)]);
  assert.deepEqual(look(), [['PFD', null, ['six', 'left'], ['gps']], ['Left', null, ['six'], ['gps']]], 'its own layout is "normal"');
  assert.equal(sc.turnPage('1', 'gps'), null);
  assert.deepEqual(look()[0], ['PFD', 'gps', ['six', 'left', 'gps'], []], 'what is shown now is not hidden under "More layouts"');
  sc.turnPage('1', '');
  assert.equal(look()[0][1], null);
  sim.s.connected = false;
  sim.emit('status');
  assert.deepEqual(look(), [[null, null, [], []], [null, null, [], []]], 'the sim is closed');
});
