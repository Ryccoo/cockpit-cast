// Instrument log (host/src/instruments.mjs): two pages reporting the same instrument key (the A330's two
// MCDUs) are logged with the details the hook sends, so we can find what tells them apart.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { InstrumentLog } from '../src/instruments.mjs';

function setup(t, aircraft = 'a330') {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-instruments-'));
  const sim = new EventEmitter();
  const state = { aircraft };
  sim.status = () => state;
  const hook = new EventEmitter();
  const splits = [];
  const registry = { consider: () => null, byKey: () => null, splitCopies: (key, panels, aircraft) => splits.push([key, panels, aircraft]) };
  const ilog = new InstrumentLog({ dataDir, sim, hook, registry });
  const lines = [];
  t.mock.method(console, 'log', (l) => lines.push(l));
  t.after(() => {
    ilog.close?.();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  const report = (from, detail, panel = null) =>
    hook.emit('instruments', {
      page: '/Pages/VCockpit/Core/VCockpit.html', texture: { w: 512, h: 512 }, from,
      instruments: [{ key: 'wasm-instrument:fmgs', tag: 'wasm-instrument', panel, url: 'x?wasm_gauge=fmgs', detail, w: 512, h: 512 }],
    });
  // One page with several copies (the same instrument twice on one panel), at the given places.
  const reportMany = (from, places) =>
    hook.emit('instruments', {
      page: '/Pages/VCockpit/Core/VCockpit.html', texture: { w: 1024, h: 512 }, from,
      instruments: places.map((panel) => ({ key: 'wasm-instrument:fmgs', tag: 'wasm-instrument', panel, url: 'x?wasm_gauge=fmgs', detail: null, w: 512, h: 512 })),
    });
  const setAircraft = (a) => {
    state.aircraft = a;
    sim.emit('status');
  };
  return { ilog, lines, report, reportMany, splits, setAircraft };
}

const copiesLogged = (lines) => lines.filter((l) => l.includes('copies of <wasm-instrument:fmgs>'));

test('two pages with the same instrument key are logged once, with both details', (t) => {
  const { ilog, lines, report } = setup(t);
  const capt = { ws: { readyState: 1 } }, fo = { ws: { readyState: 1 } };
  report(capt, '{"href":"a?1"}');
  report(capt, '{"href":"a?1"}'); // the same page again: no copy
  assert.equal(copiesLogged(lines).length, 0);
  report(fo, '{"href":"a?2"}');
  report(fo, '{"href":"a?2"}');
  const logged = copiesLogged(lines);
  assert.equal(logged.length, 1);
  assert.match(logged[0], /copy 1: \{"href":"a\?1"\}/);
  assert.match(logged[0], /copy 2: \{"href":"a\?2"\}/);
  assert.deepEqual(ilog.byAircraft.a330.instruments['wasm-instrument:fmgs'].details, ['{"href":"a?1"}', '{"href":"a?2"}']);
});

test('a reloaded page is not a second copy', (t) => {
  const { lines, report } = setup(t);
  const first = { ws: { readyState: 1 } };
  report(first, '{"href":"a"}');
  first.ws.readyState = 3; // closed
  report({ ws: { readyState: 1 } }, '{"href":"a"}');
  assert.equal(copiesLogged(lines).length, 0);
});

const open = () => ({ ws: { readyState: 1 } });

test('two copies on different panels are split, 5 s after they were reported', (t) => {
  const { lines, report, splits } = setup(t);
  report(open(), '{"panel":"VCockpit10"}', 'vcockpit10');
  report(open(), '{"panel":"VCockpit11"}', 'vcockpit11');
  assert.deepEqual(splits, []);
  t.mock.timers.tick(5000);
  assert.deepEqual(splits, [['wasm-instrument:fmgs', ['vcockpit10', 'vcockpit11'], 'a330']]);
  assert.match(copiesLogged(lines)[0], /at vcockpit10, vcockpit11: one display each/);
});

test('two copies without panels (an older hook) are logged, not split', (t) => {
  const other = setup(t);
  other.report(open(), null);
  other.report(open(), null);
  t.mock.timers.tick(5000);
  assert.deepEqual(other.splits, []);
  assert.match(copiesLogged(other.lines)[0], /shows only one of them/);
});

test('pages that reported before the aircraft name was known are split once it is', (t) => {
  const { report, splits, setAircraft } = setup(t, null);
  report(open(), null, 'vcockpit10');
  report(open(), null, 'vcockpit11');
  t.mock.timers.tick(5000);
  assert.deepEqual(splits, [], 'no aircraft, no split');
  setAircraft('a330'); // the pages do not report again
  t.mock.timers.tick(5000);
  assert.deepEqual(splits, [['wasm-instrument:fmgs', ['vcockpit10', 'vcockpit11'], 'a330']]);
});

test('the aircraft changes while a split waits: it is made for the new aircraft, never the old one', (t) => {
  const { report, splits, setAircraft } = setup(t, 'old-aircraft');
  report(open(), null, 'vcockpit10'); // the A330's pages, while the sim still names the old aircraft
  report(open(), null, 'vcockpit11');
  t.mock.timers.tick(3000);
  setAircraft('a330');
  t.mock.timers.tick(5000);
  assert.deepEqual(splits, [['wasm-instrument:fmgs', ['vcockpit10', 'vcockpit11'], 'a330']]);
});

test('two copies on one panel (one page) are split by their place on it', (t) => {
  const { lines, reportMany, splits } = setup(t, 'a320');
  const page = open();
  reportMany(page, ['vcockpit05-1', 'vcockpit05-2']);
  reportMany(page, ['vcockpit05-1', 'vcockpit05-2']); // again: nothing new
  t.mock.timers.tick(5000);
  assert.deepEqual(splits, [['wasm-instrument:fmgs', ['vcockpit05-1', 'vcockpit05-2'], 'a320']]);
  assert.equal(copiesLogged(lines).length, 1);
  assert.match(copiesLogged(lines)[0], /at vcockpit05-1, vcockpit05-2: one display each/);
});

test('a reloaded page at the same place replaces its copy', (t) => {
  const { report, splits } = setup(t);
  const first = open();
  report(first, null, 'vcockpit10');
  first.ws.readyState = 3;
  report(open(), null, 'vcockpit10');
  t.mock.timers.tick(5000);
  assert.deepEqual(splits, []);
});
