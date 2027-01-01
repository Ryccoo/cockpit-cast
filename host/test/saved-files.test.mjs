// The small files with settings (%LOCALAPPDATA%\CockpitCast\*.json) while another program, a backup or a virus scanner,
// has them open: what people saved is never lost, and what they change meanwhile neither. (screens.json: screens.test.mjs,
// layouts.json and components.json: layouts.test.mjs)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ClientServer } from '../src/clientServer.mjs';
import { Control } from '../src/control.mjs';
import { DisplayRegistry } from '../src/displayRegistry.mjs';
import { Efb } from '../src/efb.mjs';
import { SavedFile, finishSaving } from '../src/files.mjs';
import { InstrumentLog } from '../src/instruments.mjs';
import { LocalScreens } from '../src/localScreens.mjs';
import { Screens } from '../src/screens.mjs';
import { Updater } from '../src/updater.mjs';

const on = (more = {}) => Object.assign(new EventEmitter(), more);
const sim = (aircraft) => on({ status: () => ({ connected: true, inFlight: true, aircraft, title: 'Mine' }) });
const report = (key) => ({ page: { id: 1 }, texture: null, instruments: [{ key, tag: key, url: '', w: 400, h: 300 }] });
const seen = { firstSeen: '2026-01-01T00:00:00.000Z', lastSeen: '2026-01-01T00:00:00.000Z', instruments: { radio: { key: 'radio', firstSeen: '2026-01-01T00:00:00.000Z' }, pfd: { key: 'pfd', firstSeen: '2026-01-01T00:00:00.000Z' } } };
const learned = (id) => ({ id, name: `My ${id}`, tags: [id], marker: [[1, 2, 3], [4, 5, 6]], learned: true, primary: false, size: '400x300', aircraft: [], firstSeen: '2026-01-01T00:00:00.000Z' });

// file: what people saved, who reads it (open), what they change while it is in use (change), and both together (now).
const PARTS = {
  'control.json': {
    saved: { enabled: true, allowAll: false, devices: { tablet01: { name: 'Tablet', allowed: true }, phone001: { name: 'Phone', allowed: true } } },
    open: (dataDir) => new Control({ dataDir, hook: on() }),
    change: (c) => c.setAllowed('phone001', 'Phone', false),
    now: (c) => [c.enabled, c.deviceAllowed('tablet01'), c.deviceAllowed('phone001')],
    meanwhile: [false, false, false], after: [true, true, false],
  },
  'efb.json': {
    saved: { popOut: true, apps: 'large' },
    open: (dataDir) => new Efb({ dataDir, hook: on({ setEfb() {}, isEfb: () => false }), sim: sim('a'), captureConfig: on({ local: new Map(), video: new Map() }), windowTool: async () => ({ ok: true }) }),
    change: (e) => e.setApps('medium'), now: (e) => [e.popOut, e.apps], meanwhile: [false, 'medium'], after: [true, 'medium'],
  },
  'local-screens.json': {
    saved: { enabled: true, onTop: false, knobs: { holdSeconds: 10, dragAnywhere: false, tapDeselects: true } },
    open: (dataDir) => new LocalScreens({ cfg: { dataDir, port: 0 }, screens: on({ list: () => [] }), captureConfig: { setLocal() {} } }),
    change: (l) => l.setKnobs({ holdSeconds: 3 }), now: (l) => [l.onTop, l.knobs.holdSeconds, l.knobs.dragAnywhere], meanwhile: [true, 3, true], after: [false, 3, false],
  },
  'update-settings.json': { saved: { beta: false }, open: (dataDir) => Object.assign(new Updater({ cfg: { dataDir, root: dataDir, updates: false }, version: '1.0.0' }), { check() {} }), change: (u) => u.setBeta(true), now: (u) => u.beta, meanwhile: true, after: true },
  'paused-apps.json': {
    saved: { paused: ['tablet'] },
    open: (dataDir) => new ClientServer({ port: 0, hub: on({ list: () => [] }), getStatus: () => ({}), version: 'test', dataDir }),
    change: (s) => s.setPaused({ paused: false, key: 'phone', subs: new Map(), ws: { readyState: 0, send() {} } }, true, true), now: (s) => [...s.paused].sort(), meanwhile: ['phone'], after: ['phone', 'tablet'],
  },
  'displays.json': {
    saved: { displays: [learned('mine'), learned('both')] },
    open: (dataDir) => new DisplayRegistry({ builtIn: [], dataDir }),
    change: (r) => { for (const key of ['both', 'new']) r.consider({ key, w: 400, h: 300 }, 'a'); }, now: (r) => r.all().map((d) => d.name), meanwhile: ['Both', 'NEW'], after: ['My mine', 'My both', 'NEW'],
  },
  'instruments.json': {
    saved: { aircraft: { mine: seen, both: seen } },
    open: (dataDir) => { const s = sim('both'), hook = on(), log = new InstrumentLog({ dataDir, sim: s, hook, registry: on({ byKey: () => null, consider: () => null }) }); s.emit('status'); return Object.assign(log, { hook }); },
    change: (l) => { l.record(1, report('pfd')); l.save(); }, now: (l) => Object.entries(l.byAircraft).map(([a, e]) => `${a}: ${Object.values(e.instruments).map((i) => `${i.key} ${i.size} ${i.firstSeen.startsWith('2026-01-01')}`)}`).sort(),
    meanwhile: ['both: pfd 400x300 false'], after: ['both: radio undefined true,pfd 400x300 true', 'mine: radio undefined true,pfd undefined true'],
  },
  'aircraft-titles.json': {
    saved: { other: 'Other' },
    open: (dataDir) => new Screens({ cfg: { dataDir, screens: [{ id: '1' }], steamAfterSec: 30, screenMode: 'auto' }, sim: sim('mine'), hook: on({ present: () => new Set() }), registry: on({ get: () => null, byKey: () => null, all: () => [] }) }),
    change: () => {}, now: (s) => Object.keys(s.names).sort(), meanwhile: ['mine'], after: ['mine', 'other'],
  },
};

function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-saved-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
/// Another program has the file open until unlock(): it can be neither read nor replaced.
function inUse(t, file) {
  let locked = true;
  const busy = () => { throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' }); }, { readFileSync, renameSync, writeFileSync } = fs;
  t.mock.method(fs, 'readFileSync', (f, ...a) => (locked && f === file ? busy() : readFileSync(f, ...a)));
  t.mock.method(fs, 'renameSync', (a, b) => (locked && [a, b].includes(file) ? busy() : renameSync(a, b)));
  t.mock.method(fs, 'writeFileSync', (f, ...a) => (locked && f === file ? busy() : writeFileSync(f, ...a)));
  return { lock: () => { locked = true; }, unlock: () => { locked = false; }, onDisk: () => readFileSync(file, 'utf8') };
}

test('a file that is in use when something changes is written as soon as that ends, and a failed write leaves it whole', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const dir = scratch(t), file = path.join(dir, 'control.json'), open = () => new Control({ dataDir: dir, hook: on() }), c = open();
  c.setEnabled(true);
  const use = inUse(t, file), before = use.onDisk();
  c.setAllowed('tablet01', 'Tablet', true);
  c.setAllowAll(true);
  assert.deepEqual([c.deviceAllowed('tablet01'), use.onDisk()], [true, before], 'it counts at once');
  use.unlock();
  t.mock.timers.tick(5000);
  const now = open();
  assert.deepEqual([now.enabled, now.allowAll, now.deviceAllowed('tablet01')], [true, true, true]);
  t.mock.method(fs, 'writeFileSync', () => { throw new Error('ENOSPC'); });
  const whole = use.onDisk();
  c.setEnabled(false);
  t.mock.timers.tick(60_000);
  assert.deepEqual([c.enabled, use.onDisk()], [false, whole]);
});

test('while control.json cannot be read, a device that may be stopped in it does not press, whatever is switched on', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const dir = scratch(t), file = path.join(dir, 'control.json');
  fs.writeFileSync(file, JSON.stringify({ enabled: false, allowAll: false, devices: { phone001: { name: 'Phone', allowed: false } } }));
  const use = inUse(t, file), c = new Control({ dataDir: dir, hook: on() }), may = () => ['phone001', 'other001', 'tablet01'].map((id) => c.deviceAllowed(id));
  c.setEnabled(true); c.setAllowAll(true); c.setAllowed('tablet01', 'Tablet', true);
  assert.deepEqual(may(), [false, false, true], 'only one that is allowed by itself');
  let told = 0;
  c.on('change', () => told++);
  use.unlock();
  t.mock.timers.tick(5000);
  assert.deepEqual([may(), c.enabled, told], [[false, true, true], true, 1]);
});

test('what still waits to be written is written when CockpitCast quits', (t) => {
  const dir = scratch(t), file = path.join(dir, 'control.json'), open = () => new Control({ dataDir: dir, hook: on() }), c = open();
  c.setAllowAll(true);
  const use = inUse(t, file);
  c.setAllowed('phone001', 'Phone', false); // could not be written
  const started = open();
  started.setAllowed('tablet01', 'Tablet', false); // could not even be read
  use.unlock();
  finishSaving();
  const now = open();
  assert.deepEqual([now.allowAll, now.devices.phone001?.allowed, now.devices.tablet01?.allowed], [true, false, false]);
  use.lock();
  const before = use.onDisk();
  now.setAllowAll(false);
  finishSaving(); // (still in use: it gives up)
  assert.equal(use.onDisk(), before);
});

test('learned displays that people changed or removed while displays.json was in use', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const dir = scratch(t), file = path.join(dir, 'displays.json'), open = () => new DisplayRegistry({ builtIn: [], dataDir: dir });
  fs.writeFileSync(file, JSON.stringify({ displays: [learned('changed'), learned('removed'), learned('left')] }));
  const use = inUse(t, file), r = open();
  for (const key of ['changed', 'removed']) r.consider({ key, w: 400, h: 300 }, 'a');
  r.update('changed', { primary: true });
  r.forget('removed');
  use.unlock();
  t.mock.timers.tick(5000);
  for (const x of [r, open()]) assert.deepEqual(x.all().map((d) => [d.id, d.primary]), [['changed', true], ['left', false]]);
});

test('a write that fails is told, also when it waited before', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const file = path.join(scratch(t), 'x.json'), said = [], log = { info() {}, warn: (m) => said.push(m.replace(file, 'x.json')) };
  const use = inUse(t, file), s = new SavedFile(file, { log, take() {}, give: () => '{}' });
  s.save();
  t.mock.timers.tick(3000);
  assert.equal(said.length, 1, 'in use: told once');
  t.mock.method(fs, 'writeFileSync', () => { throw new Error('ENOSPC'); });
  use.unlock();
  t.mock.timers.tick(60_000);
  assert.deepEqual(said.slice(1), ['cannot save x.json: ENOSPC']);
});

test('a damaged file is kept under another name', (t) => {
  const dir = scratch(t), file = path.join(dir, 'control.json');
  for (const text of ['{"enabled": tr', '', 'null']) {
    fs.writeFileSync(file, text);
    const c = new Control({ dataDir: dir, hook: on() });
    assert.deepEqual([c.enabled, c.allowAll, c.devices], [false, false, {}]);
    c.setEnabled(true);
    const kept = fs.readdirSync(dir).filter((f) => f.startsWith('control.unreadable-'));
    assert.deepEqual(kept.map((f) => fs.readFileSync(path.join(dir, f), 'utf8')), [text]);
    for (const f of kept) fs.unlinkSync(path.join(dir, f));
  }
});

for (const [name, p] of Object.entries(PARTS)) test(`${name}, in use when CockpitCast starts: what people saved comes back, with what changed meanwhile`, (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const dir = scratch(t), file = path.join(dir, name), text = JSON.stringify(p.saved);
  fs.writeFileSync(file, text);
  const use = inUse(t, file), part = p.open(dir);
  t.after(() => part.close?.());
  p.change(part);
  assert.deepEqual(p.now(part), p.meanwhile);
  t.mock.timers.tick(8000);
  use.unlock();
  assert.equal(use.onDisk(), text, 'not written over');
  t.mock.timers.tick(60_000);
  assert.deepEqual(p.now(part), p.after);
  const again = p.open(dir);
  t.after(() => again.close?.());
  assert.deepEqual(p.now(again), p.after, 'and it is saved');
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.json')), [name], 'nothing had to be set aside');
});
