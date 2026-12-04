// Display registry (host/src/displayRegistry.mjs): two copies of an instrument with one key, each on its own
// cockpit panel (the A330's two MCDUs, PFDs and NDs), become one display per panel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DisplayRegistry } from '../src/displayRegistry.mjs';

const FMGS = 'wasm-instrument:fmgs';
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

test('two panels with the same key: the existing display becomes copy 1, the other panel gets copy 2', (t) => {
  const { reg, changes } = setup(t);
  const first = reg.consider({ key: FMGS, w: 450, h: 400 }, 'microsoft-a330');
  assert.equal(first.name, 'Fmgs');
  const added = reg.splitCopies(FMGS, ['vcockpit11', 'vcockpit10']);

  assert.equal(added.length, 1);
  const one = reg.get(first.id), two = added[0];
  assert.deepEqual(one.tags, [`${FMGS}@vcockpit10`], 'the lower panel number is copy 1');
  assert.equal(one.name, 'Fmgs 1');
  assert.deepEqual(two.tags, [`${FMGS}@vcockpit11`]);
  assert.equal(two.name, 'Fmgs 2');
  assert.equal(two.id, 'wasm-instrument-fmgs-2');
  assert.notDeepEqual(two.marker, one.marker);

  const table = reg.hookTable();
  assert.equal(table[`${FMGS}@vcockpit10`].id, one.id);
  assert.equal(table[`${FMGS}@vcockpit11`].id, two.id);
  assert.equal(table[FMGS].id, one.id, 'a page without a panel shows copy 1');
  assert.equal(reg.byKey(FMGS).id, one.id);
  assert.equal(reg.byKey(`${FMGS}@vcockpit11`).id, two.id);

  // Reported again: nothing changes, and the instrument is not learned a second time.
  const before = changes();
  assert.deepEqual(reg.splitCopies(FMGS, ['vcockpit10', 'vcockpit11']), []);
  assert.equal(reg.consider({ key: FMGS, panel: 'vcockpit11', w: 450, h: 400 }, 'microsoft-a330').id, two.id);
  assert.equal(changes(), before);
  assert.equal(reg.learned.length, 2);
});

test('a renamed display keeps its name; another aircraft with two copies reuses copies 1 and 2', (t) => {
  const { reg } = setup(t);
  const first = reg.consider({ key: FMGS, w: 450, h: 400 }, 'microsoft-a330');
  reg.update(first.id, { name: 'Captain MCDU' });
  const [two] = reg.splitCopies(FMGS, ['vcockpit10', 'vcockpit11']);
  assert.equal(reg.get(first.id).name, 'Captain MCDU');

  assert.deepEqual(reg.splitCopies(FMGS, ['vcockpit06', 'vcockpit05']), [], 'no new displays');
  assert.deepEqual(reg.get(first.id).tags, [`${FMGS}@vcockpit10`, `${FMGS}@vcockpit05`]);
  assert.deepEqual(reg.get(two.id).tags, [`${FMGS}@vcockpit11`, `${FMGS}@vcockpit06`]);

  // A third panel in a cockpit gets copy 3.
  const [three] = reg.splitCopies(FMGS, ['vcockpit10', 'vcockpit11', 'vcockpit12']);
  assert.equal(three.name, 'Fmgs 3');
  assert.deepEqual(three.tags, [`${FMGS}@vcockpit12`]);
});

test('the split is saved', (t) => {
  const { reg, open } = setup(t);
  const first = reg.consider({ key: FMGS, w: 450, h: 400 }, 'microsoft-a330');
  const [two] = reg.splitCopies(FMGS, ['vcockpit10', 'vcockpit11']);
  const again = open();
  assert.equal(again.get(first.id).copy, 1);
  assert.equal(again.get(two.id).copy, 2);
  assert.equal(again.byKey(`${FMGS}@vcockpit11`).id, two.id);
});

test('built-in displays, unknown keys and a single panel are not split', (t) => {
  const { reg, changes } = setup(t);
  assert.deepEqual(reg.splitCopies('wtg1000-pfd', ['vcockpit01', 'vcockpit02']), []);
  assert.deepEqual(reg.get('pfd').tags, ['wtg1000-pfd']);
  assert.deepEqual(reg.splitCopies('not-a-display', ['vcockpit01', 'vcockpit02']), []);
  reg.consider({ key: FMGS, w: 450, h: 400 }, 'microsoft-a330');
  assert.deepEqual(reg.splitCopies(FMGS, ['vcockpit10', 'vcockpit10']), []);
  assert.deepEqual(reg.byKey(FMGS).tags, [FMGS]);
  assert.equal(changes(), 1, 'only the learned display');
});
