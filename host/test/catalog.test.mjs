// The saved pictures of the displays for the editor's Insert window (host/src/catalog.mjs): kept on disk, and
// taken only of a display that has none yet or when a person asks. Nothing is captured for them otherwise.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CaptureConfig } from '../src/captureConfig.mjs';
import { DisplayCatalog } from '../src/catalog.mjs';
import { FrameHub } from '../src/frameHub.mjs';
import { encodeClientFrame } from '../src/protocol.mjs';

const PICTURE = 40_000, BLANK = 500; // bytes of a JPEG of 1024x768
const { setTimeout: realTimeout } = globalThis, later = () => new Promise((r) => realTimeout(r, 5)); // (not the mocked one)

function setup(t, present = ['pfd', 'mfd', 'cdu'], had = []) {
  t.mock.method(console, 'log', () => {});
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: Date.now() });
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-catalog-')), thumbs = path.join(dataDir, 'thumbs');
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  fs.mkdirSync(thumbs);
  for (const id of had) fs.writeFileSync(path.join(thumbs, `${id}.jpg`), 'old');
  const cockpit = new Set(present), all = [...present, 'other'].map((id) => ({ id, name: id }));
  const hook = Object.assign(new EventEmitter(), { present: () => new Set(cockpit) });
  const registry = Object.assign(new EventEmitter(), { all: () => all, ids: () => all.map((d) => d.id), get: (id) => all.find((d) => d.id === id) ?? null, byKey: () => null });
  const sim = Object.assign(new EventEmitter(), { status: () => ({ connected: true }) });
  const hub = new EventEmitter(), instruments = Object.assign(new EventEmitter(), { aircraft: 'a330', byAircraft: {} });
  const open = () => { const c = new DisplayCatalog({ registry, instruments, hook, sim, hub, dataDir }); t.after(() => c.close()); return c; };
  const catalog = open(), seen = { wanted: 0, change: 0 };
  for (const name of Object.keys(seen)) catalog.on(name, () => seen[name]++);
  // A frame from capture.dll, and the time for it to get on the disk.
  const frame = async (id, bytes = PICTURE, event = 'frame') => {
    hub.emit(event, { id, width: 1024, height: 768, frame: encodeClientFrame(id, 1024, 768, 1, Date.now(), Buffer.alloc(bytes, id)) });
    for (let i = 0; i < 400 && catalog.saving.size; i++) await later();
  };
  const wanted = () => [...catalog.wanted().keys()], tick = (s) => { for (let i = 0; i < s; i++) t.mock.timers.tick(1000); };
  const onDisk = (id) => fs.readFileSync(path.join(thumbs, `${id}.jpg`)).length;
  return { catalog, open, hook, cockpit, wanted, tick, frame, onDisk, seen };
}

test('a display without a picture gets one by itself, once its page is a few seconds old', async (t) => {
  const { catalog, wanted, tick, frame, onDisk } = setup(t, ['pfd', 'mfd'], ['mfd']);
  catalog.setViewers(1);
  assert.deepEqual(wanted(), []);
  tick(20);
  assert.deepEqual([...catalog.wanted()], [['pfd', 0.5]], 'below 1: it takes turns, and takes no display from a screen');
  await frame('pfd', BLANK);
  assert.deepEqual([wanted(), catalog.thumbFile('pfd')], [[], null], 'still dark');
  tick(50);
  assert.deepEqual(wanted(), []);
  tick(15);
  assert.deepEqual(wanted(), ['pfd'], 'looked at again after a minute');
  await frame('pfd');
  assert.deepEqual(wanted(), []);
  assert.equal(onDisk('pfd'), PICTURE);
  assert.ok(catalog.build().displays.pfd.thumbAt);
  assert.deepEqual([catalog.build().taking, catalog.build().missed], [0, []], 'nobody asked: the button says nothing of it');
});

test('a display without a picture that sends nothing: asked for a minute in ten, and the button is not in its way', async (t) => {
  const { catalog, wanted, tick, frame, cockpit } = setup(t, ['pfd', 'cdu'], ['pfd']);
  catalog.setViewers(1);
  let asked = 0;
  for (let s = 0; s < 3600; s++) {
    tick(1);
    asked += wanted().length;
    assert.equal(catalog.build().taking, 0);
  }
  assert.ok(asked > 60 && asked < 460, `asked for ${asked} of 3600 s`);
  catalog.refresh(); // the person can still ask
  assert.equal(catalog.build().taking, 2);
  await frame('pfd');
  tick(70);
  assert.deepEqual([wanted(), catalog.build().taking, catalog.build().missed], [[], 0, ['cdu']], 'and is told which gave none');
  catalog.refresh();
  assert.deepEqual(catalog.build().missed, []);
  await frame('cdu');
  tick(70);
  assert.deepEqual(catalog.build().missed, ['pfd']);
  catalog.setViewers(0);
  catalog.setViewers(1);
  assert.deepEqual(catalog.build().missed, ['pfd'], 'the page was hidden meanwhile: said when it is back');
  cockpit.delete('pfd');
  tick(5);
  cockpit.add('pfd');
  assert.deepEqual(catalog.build().missed, [], 'another flight');
});

test('with a picture of each, an open editor captures nothing, however long', (t) => {
  const { catalog, wanted, tick, hook, seen } = setup(t, ['pfd', 'mfd'], ['pfd', 'mfd']);
  catalog.setViewers(1);
  for (let hour = 0; hour < 3; hour++) { hook.emit('status'); tick(3600); assert.deepEqual(wanted(), []); }
  assert.equal(seen.wanted, 0);
});

test('Refresh pictures: a new one of each display in the cockpit, and how many are to come', async (t) => {
  const { catalog, wanted, tick, frame, onDisk, seen } = setup(t, ['pfd', 'mfd', 'cdu'], ['pfd', 'mfd', 'other']);
  catalog.setViewers(1);
  catalog.refresh();
  assert.deepEqual(wanted(), ['pfd', 'mfd', 'cdu'], 'at once, and not those of other aircraft');
  assert.equal(catalog.build().taking, 3);
  await frame('mfd');
  assert.deepEqual([wanted(), onDisk('mfd'), onDisk('pfd')], [['pfd', 'cdu'], PICTURE, 3]);
  catalog.refresh(); // pressed again meanwhile
  assert.deepEqual(wanted(), ['pfd', 'cdu', 'mfd']);
  for (const id of ['mfd', 'pfd', 'cdu']) await frame(id);
  assert.equal(catalog.build().taking, 0);
  seen.change = 0;
  tick(1);
  assert.equal(seen.change, 1, 'the editor is told');
});

test('Refresh pictures: a dark display keeps its old picture, and one that sends nothing is given up after a minute', async (t) => {
  const { catalog, wanted, tick, frame, onDisk, seen } = setup(t, ['pfd', 'cdu'], ['pfd', 'cdu']);
  catalog.setViewers(1);
  catalog.refresh();
  for (const id of ['pfd', 'cdu']) await frame(id, BLANK);
  tick(1);
  assert.equal(seen.change, 1, 'done at once: the editor is told, so its button works again');
  catalog.refresh();
  await frame('pfd', BLANK);
  assert.deepEqual([wanted(), onDisk('pfd')], [['cdu'], 3]);
  tick(55);
  assert.deepEqual(wanted(), ['cdu']);
  tick(10);
  assert.deepEqual([wanted(), onDisk('cdu')], [[], 3]);
});

test('Refresh pictures: a display that did not change since its last frame is done with that one', async (t) => {
  const { catalog, wanted, frame, onDisk } = setup(t, ['pfd', 'mfd'], ['pfd', 'mfd']);
  catalog.setViewers(1);
  await frame('pfd', PICTURE + 1); // a screen showed it, less than a minute after the saved picture
  assert.equal(onDisk('pfd'), 3);
  await frame('pfd', PICTURE + 1, 'same');
  assert.equal(onDisk('pfd'), 3, 'nobody asked');
  catalog.refresh();
  await frame('pfd', PICTURE + 1, 'same');
  assert.deepEqual([wanted(), onDisk('pfd')], [['mfd'], PICTURE + 1]);
});

test('nothing is taken by itself with no editor open; what a person asked for goes on until the aircraft goes', (t) => {
  const { catalog, wanted, tick, cockpit, hook } = setup(t);
  tick(60);
  assert.deepEqual(wanted(), []);
  catalog.setViewers(1);
  assert.equal(wanted().length, 3);
  catalog.setViewers(0);
  assert.deepEqual(wanted(), []);
  catalog.setViewers(1);
  catalog.refresh();
  catalog.setViewers(0); // the window is minimised
  tick(5);
  assert.equal(wanted().length, 3);
  cockpit.delete('cdu');
  hook.emit('status');
  assert.deepEqual(wanted(), ['pfd', 'mfd']);
});

test('a picture that cannot be written: one try, the person is told, and frames of a screen do not try each time', async (t) => {
  const { catalog, wanted, tick, frame, seen } = setup(t, ['pfd'], ['pfd']);
  const lines = [], failed = () => lines.filter((l) => /cannot save/.test(l)).length;
  for (const out of ['log', 'warn', 'error']) t.mock.method(console, out, (...a) => lines.push(a.join(' ')));
  fs.mkdirSync(path.join(catalog.dir, 'pfd.jpg.tmp')); // in the way
  catalog.setViewers(1);
  catalog.refresh();
  await frame('pfd');
  assert.deepEqual([wanted(), catalog.build().missed, failed()], [[], ['pfd'], 1]);
  tick(30);
  for (let i = 0; i < 5; i++) await frame('pfd');
  assert.equal(failed(), 1);
  fs.rmdirSync(path.join(catalog.dir, 'pfd.jpg.tmp'));
  tick(40);
  seen.change = 0;
  await frame('pfd'); // a screen shows it
  tick(1);
  assert.deepEqual([failed(), catalog.build().missed, seen.change], [1, [], 1], 'the editor is told that it has one now');
});

test('27 displays, two of them on screens, one that sends nothing: all others have a new picture within seconds', async (t) => {
  const all = Array.from({ length: 27 }, (_, i) => `d${i + 1}`), { catalog, tick, frame, onDisk } = setup(t, all, all);
  const cc = new CaptureConfig({ jpegQuality: 80, heartbeatTimeoutMs: 3000, maxCaptureFps: 30 }, { registry: { all: () => all.map((id) => ({ id })) }, present: () => new Set(all) });
  t.after(() => cc.close());
  const watch = () => cc.setWanted(new Map([...catalog.wanted(), ['d1', 10], ['d2', 10]]));
  catalog.on('wanted', watch);
  catalog.setViewers(1);
  for (const press of [1, 2]) {
    catalog.refresh();
    for (let s = 0; s < 20; s++) {
      const captured = cc.current.displays.filter((d) => d.enabled).map((d) => d.id);
      assert.ok(captured.length <= 16 && captured.includes('d1') && captured.includes('d2'), `press ${press}, second ${s}: ${captured}`);
      for (const id of captured) if (id !== 'd9') { await frame(id, PICTURE + press); cc.frameSeen(id); }
      tick(1);
    }
    assert.deepEqual(all.filter((id) => onDisk(id) !== PICTURE + press), ['d9']);
  }
});

test('a display that a screen shows: a new picture at most once a minute, and the editor is told of the first only', async (t) => {
  const { catalog, tick, frame, onDisk, seen } = setup(t, ['pfd']);
  catalog.hook.emit('status');
  await frame('pfd');
  assert.equal(catalog.thumbFile('pfd'), null, 'the page is new: often still loading');
  tick(16);
  await frame('pfd');
  assert.equal(onDisk('pfd'), PICTURE);
  tick(1);
  seen.change = 0;
  await frame('pfd', PICTURE + 1);
  assert.equal(onDisk('pfd'), PICTURE);
  tick(60);
  await frame('pfd', PICTURE + 2);
  assert.equal(onDisk('pfd'), PICTURE + 2);
  assert.equal(seen.change, 0);
});

test('the pictures are there after a restart', async (t) => {
  const { catalog, open, frame } = setup(t, ['pfd']);
  catalog.setViewers(1);
  catalog.refresh();
  await frame('pfd');
  const again = open();
  assert.ok(again.thumbFile('pfd') && again.build().displays.pfd.thumbAt);
  again.setViewers(1);
  t.mock.timers.tick(20_000);
  assert.deepEqual([...again.wanted()], []);
});

test('capture.dll says that a picture did not change: that is news of the display too, once there is a picture', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const hub = new FrameHub(), seen = [];
  for (const event of ['frame', 'same']) hub.on(event, (d) => seen.push(`${event} ${d.id}`));
  hub.touch('pfd');
  hub.put({ id: 'pfd', width: 8, height: 8, jpeg: Buffer.alloc(9) });
  hub.touch('pfd');
  assert.deepEqual(seen, ['frame pfd', 'same pfd']);
});
