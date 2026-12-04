// Instrument log (host/src/instruments.mjs): two pages reporting the same instrument key (the A330's two
// MCDUs) are logged with the details the hook sends, so we can find what tells them apart.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { InstrumentLog } from '../src/instruments.mjs';

function setup(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-instruments-'));
  const sim = new EventEmitter();
  sim.status = () => ({ aircraft: 'a330' });
  const hook = new EventEmitter();
  const splits = [];
  const registry = { consider: () => null, byKey: () => null, splitCopies: (key, panels) => splits.push([key, panels]) };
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
  return { ilog, lines, report, splits };
}

const copiesLogged = (lines) => lines.filter((l) => l.includes('pages report <wasm-instrument:fmgs>'));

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
  assert.match(logged[0], /page 1: \{"href":"a\?1"\}/);
  assert.match(logged[0], /page 2: \{"href":"a\?2"\}/);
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

test('two copies on different panels are split into one display per panel; without panels they are not', (t) => {
  const { lines, report, splits } = setup(t);
  report({ ws: { readyState: 1 } }, '{"panel":"VCockpit10"}', 'vcockpit10');
  report({ ws: { readyState: 1 } }, '{"panel":"VCockpit11"}', 'vcockpit11');
  assert.deepEqual(splits, [['wasm-instrument:fmgs', ['vcockpit10', 'vcockpit11']]]);
  assert.match(copiesLogged(lines)[0], /on panels vcockpit10, vcockpit11: one display each/);

  const other = setup(t);
  other.report({ ws: { readyState: 1 } }, null);
  other.report({ ws: { readyState: 1 } }, null);
  assert.deepEqual(other.splits, []);
  assert.match(copiesLogged(other.lines)[0], /shows only one of them/);
});
