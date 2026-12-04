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
  const registry = { consider: () => null, byKey: () => null };
  const ilog = new InstrumentLog({ dataDir, sim, hook, registry });
  const lines = [];
  t.mock.method(console, 'log', (l) => lines.push(l));
  t.after(() => {
    ilog.close?.();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  const report = (from, detail) =>
    hook.emit('instruments', {
      page: '/Pages/VCockpit/Core/VCockpit.html', texture: { w: 512, h: 512 }, from,
      instruments: [{ key: 'wasm-instrument:fmgs', tag: 'wasm-instrument', url: 'x?wasm_gauge=fmgs', detail, w: 512, h: 512 }],
    });
  return { ilog, lines, report };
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
