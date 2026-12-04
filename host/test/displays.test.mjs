// Display registry (host/src/displayRegistry.mjs): two copies of an instrument with one key, each on its own
// cockpit panel (the A330's two MCDUs, PFDs and NDs), become one display per panel. Which panel holds which
// copy is kept per aircraft: panel names are only numbers in one aircraft's panel.cfg.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DisplayRegistry } from '../src/displayRegistry.mjs';

const FMGS = 'wasm-instrument:fmgs';
const A330 = 'microsoft-a330';
const BUILT_IN = [{ id: 'pfd', name: 'PFD', tags: ['wtg1000-pfd'], marker: [[5, 185, 70], [185, 5, 70]] }];

function setup(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-displays-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  t.mock.method(console, 'log', () => {});
  const open = () => new DisplayRegistry({ builtIn: BUILT_IN, dataDir });
  const reg = open();
  let changes = 0;
  reg.on('change', () => changes++);
  return { reg, open, changes: () => changes };
}

// The A330 loaded, its MCDU learned and split over VCockpit10 and VCockpit11.
function a330(reg) {
  reg.setAircraft(A330);
  const one = reg.consider({ key: FMGS, panel: 'vcockpit10', w: 450, h: 400 }, A330);
  const [two] = reg.splitCopies(FMGS, ['vcockpit11', 'vcockpit10'], A330);
  return { one: reg.get(one.id), two };
}

test('two panels with the same key: the existing display becomes copy 1, the other panel gets copy 2', (t) => {
  const { reg, changes } = setup(t);
  const { one, two } = a330(reg);
  assert.equal(one.name, 'Fmgs 1');
  assert.equal(one.copy, 1);
  assert.deepEqual(one.tags, [FMGS], 'copy 1 keeps the plain key');
  assert.equal(two.name, 'Fmgs 2');
  assert.equal(two.id, 'wasm-instrument-fmgs-2');
  assert.notDeepEqual(two.marker, one.marker);

  const table = reg.hookTable();
  assert.equal(table[`${FMGS}@vcockpit10`].id, one.id, 'the lower panel number is copy 1');
  assert.equal(table[`${FMGS}@vcockpit11`].id, two.id);
  assert.equal(table[FMGS].id, one.id, 'a page without a panel shows copy 1');
  assert.equal(Object.keys(table).some((k) => k.includes('@copy')), false);
  assert.equal(reg.byKey(`${FMGS}@vcockpit11`).id, two.id);
  assert.equal(reg.byKey(FMGS).id, one.id);

  // Reported again: nothing changes, and the instrument is not learned a second time.
  const before = changes();
  assert.deepEqual(reg.splitCopies(FMGS, ['vcockpit10', 'vcockpit11'], A330), []);
  assert.equal(reg.consider({ key: FMGS, panel: 'vcockpit11', w: 450, h: 400 }, A330).id, two.id);
  assert.equal(changes(), before);
  assert.equal(reg.learned.length, 2);
});

test('another aircraft with one copy on a panel the A330 uses for copy 2 still shows copy 1', (t) => {
  const { reg } = setup(t);
  const { one, two } = a330(reg);
  reg.setAircraft('other');
  const table = reg.hookTable();
  assert.equal(table[`${FMGS}@vcockpit11`], undefined, "the A330's panels are not in another aircraft's table");
  assert.equal(table[FMGS].id, one.id);
  assert.equal(reg.consider({ key: FMGS, panel: 'vcockpit11', w: 450, h: 400 }, 'other').id, one.id);
  assert.equal(reg.get(two.id).aircraft.includes('other'), false);
  reg.setAircraft(A330);
  assert.equal(reg.hookTable()[`${FMGS}@vcockpit11`].id, two.id, 'back in the A330');
});

test('another aircraft with two copies numbers its own panels in order, reusing copies 1 and 2', (t) => {
  const { reg } = setup(t);
  const { one, two } = a330(reg);
  reg.setAircraft('other');
  // Its copies are on VCockpit11 (the A330's copy 2 panel) and VCockpit12.
  assert.deepEqual(reg.splitCopies(FMGS, ['vcockpit12', 'vcockpit11'], 'other'), [], 'no new displays');
  const table = reg.hookTable();
  assert.equal(table[`${FMGS}@vcockpit11`].id, one.id, 'its lower panel is copy 1');
  assert.equal(table[`${FMGS}@vcockpit12`].id, two.id);
  // A third panel gets copy 3.
  const [three] = reg.splitCopies(FMGS, ['vcockpit11', 'vcockpit12', 'vcockpit13'], 'other');
  assert.equal(three.name, 'Fmgs 3');
});

test('a renamed display keeps its name', (t) => {
  const { reg } = setup(t);
  reg.setAircraft(A330);
  const first = reg.consider({ key: FMGS, w: 450, h: 400 }, A330);
  reg.update(first.id, { name: 'Captain MCDU' });
  reg.splitCopies(FMGS, ['vcockpit10', 'vcockpit11'], A330);
  assert.equal(reg.get(first.id).name, 'Captain MCDU');
});

test('forgetting copy 1: the key is learned again and becomes copy 1; forgetting copy 2: a new copy 2', (t) => {
  const { reg } = setup(t);
  const { one, two } = a330(reg);
  reg.forget(one.id);
  assert.equal(reg.byKey(FMGS), null, 'copy 2 does not stand in for the plain key');
  const again = reg.consider({ key: FMGS, panel: 'vcockpit10', w: 450, h: 400 }, A330);
  assert.ok(again);
  assert.deepEqual(reg.splitCopies(FMGS, ['vcockpit10', 'vcockpit11'], A330), []);
  assert.equal(reg.get(again.id).copy, 1);
  assert.equal(reg.hookTable()[`${FMGS}@vcockpit10`].id, again.id);
  assert.equal(reg.hookTable()[FMGS].id, again.id);

  reg.forget(two.id);
  const [newTwo] = reg.splitCopies(FMGS, ['vcockpit10', 'vcockpit11'], A330);
  assert.equal(newTwo.copy, 2);
  assert.deepEqual(reg.learned.map((d) => d.copy).sort(), [1, 2]);
});

test('adding the plain key by hand after a split is refused (it is copy 1)', (t) => {
  const { reg } = setup(t);
  a330(reg);
  assert.throws(() => reg.add({ key: FMGS }, A330), /already a display/);
  assert.throws(() => reg.add({ key: `${FMGS}@vcockpit10` }, A330), /bad instrument key/);
});

test('the split is saved', (t) => {
  const { reg, open } = setup(t);
  const { one, two } = a330(reg);
  const again = open();
  again.setAircraft(A330);
  assert.equal(again.get(one.id).copy, 1);
  assert.equal(again.get(two.id).copy, 2);
  assert.equal(again.byKey(`${FMGS}@vcockpit11`).id, two.id);
  assert.equal(again.hookTable()[`${FMGS}@vcockpit10`].id, one.id);
});

test('built-in displays, unknown keys, a single panel and an unknown aircraft are not split', (t) => {
  const { reg, changes } = setup(t);
  assert.deepEqual(reg.splitCopies('wtg1000-pfd', ['vcockpit01', 'vcockpit02'], A330), []);
  assert.deepEqual(reg.get('pfd').tags, ['wtg1000-pfd']);
  assert.deepEqual(reg.splitCopies('not-a-display', ['vcockpit01', 'vcockpit02'], A330), []);
  reg.consider({ key: FMGS, w: 450, h: 400 }, A330);
  assert.deepEqual(reg.splitCopies(FMGS, ['vcockpit10', 'vcockpit10'], A330), []);
  assert.deepEqual(reg.splitCopies(FMGS, ['vcockpit10', 'vcockpit11'], null), []);
  assert.equal(reg.byKey(FMGS).copy, undefined);
  assert.equal(changes(), 1, 'only the learned display');
});

test('broken copy data in displays.json: kept as an ordinary display, or dropped if nothing could find it', (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-displays-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  t.mock.method(console, 'log', () => {});
  const m = [[5, 185, 70], [185, 5, 70]];
  fs.writeFileSync(path.join(dataDir, 'displays.json'), JSON.stringify({ displays: [
    { id: 'one', name: 'Fmgs 1', tags: [FMGS], copyOf: FMGS, copy: 1, panels: ['vcockpit10'], marker: m },
    { id: 'two', name: 'Fmgs 2', tags: [`${FMGS}@copy2`], copyOf: FMGS, copy: 2, panels: { a330: 'bad panel!' }, marker: m },
    { id: 'ok', name: 'PFD 2', tags: ['wasm-instrument:pfd@copy2'], copyOf: 'wasm-instrument:pfd', copy: 2, panels: { a330: 'vcockpit06' }, marker: m },
  ] }));
  const reg = new DisplayRegistry({ builtIn: [], dataDir });
  assert.deepEqual(reg.learned.map((d) => d.id), ['one', 'ok']);
  assert.equal(reg.get('one').copy, undefined);
  assert.deepEqual(reg.get('one').tags, [FMGS]);
  assert.equal(reg.get('ok').copy, 2);
});
