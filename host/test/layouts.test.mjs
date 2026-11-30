// Layout store (src/layouts.mjs): button items, and default layouts added by a newer version.
import { test } from 'node:test';
import assert from 'node:assert/strict';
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
    assert.ok(l.gauges.filter((g) => g.type === 'button').length >= 40);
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
