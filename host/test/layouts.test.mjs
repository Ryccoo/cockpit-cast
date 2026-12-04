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

test('a failed write while updating the saved file keeps the layouts that were read', (t) => {
  const dir = scratch(t);
  const mine = layout([button({ label: 'MINE', event: 'AS1000_PFD_SOFTKEYS_1' })]);
  // An older file (no defaultsSeen): loading it writes the file again, and that write fails.
  fs.writeFileSync(path.join(dir, 'layouts.json'), JSON.stringify({ layouts: [mine] }));
  fs.mkdirSync(path.join(dir, 'layouts.json.tmp')); // a folder where the temporary file goes: the write fails
  const store = new LayoutStore(dir);
  assert.ok(store.list().some((l) => l.id === 'test' && l.gauges[0].options.label === 'MINE'), 'my layout is still there');
});
