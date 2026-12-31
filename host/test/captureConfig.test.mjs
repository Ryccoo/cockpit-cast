// What capture.dll is asked for (host/src/captureConfig.mjs): at most 16 displays. Screens and devices
// always get theirs; previews (the catalog's pictures, below 1 fps) that do not fit take turns.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CaptureConfig } from '../src/captureConfig.mjs';

const ids = (n, p = 'd') => Array.from({ length: n }, (_, i) => `${p}${i + 1}`);

function setup(t, count) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 });
  const displays = ids(count).map((id, i) => ({ id, marker: [[i, 0, 0], [0, i, 0]] }));
  const registry = { all: () => displays };
  const cc = new CaptureConfig({ jpegQuality: 80, heartbeatTimeoutMs: 3000, maxCaptureFps: 30 }, { registry, present: () => new Set(displays.map((d) => d.id)) });
  t.after(() => cc.close());
  const picked = () => cc.current.displays.map((d) => d.id);
  return { cc, picked };
}

test('everything fits: all previews at once, nothing takes turns', (t) => {
  const { cc, picked } = setup(t, 10);
  cc.setWanted(new Map(ids(10).map((id) => [id, 0.2])));
  assert.deepEqual(picked(), ids(10));
  assert.equal(cc.current.displays[0].maxFps, 0.2);
});

test('20 previews: 16, then the other 4, then a 10 s rest, then again; a screen keeps its slot', (t) => {
  const { cc, picked } = setup(t, 21);
  // d21 is on a screen (10 fps); d1..d20 are previews.
  cc.setWanted(new Map([...ids(20).map((id) => [id, 0.2]), ['d21', 10]]));
  const first = picked();
  assert.equal(first.length, 16);
  assert.ok(first.includes('d21'));
  assert.deepEqual(first.filter((id) => id !== 'd21'), ids(15));
  assert.equal(cc.current.displays.find((d) => d.id === 'd1').maxFps, 1, 'a batch asks for a picture soon');

  // Every preview in the batch sent a picture: the next batch at once.
  for (const id of ids(15)) cc.frameSeen(id);
  assert.deepEqual(picked().filter((id) => id !== 'd21'), ['d16', 'd17', 'd18', 'd19', 'd20']);

  // One of them never sends a picture: the batch ends after 8 s anyway, then the rest.
  for (const id of ['d16', 'd17', 'd18', 'd19']) cc.frameSeen(id);
  t.mock.timers.tick(8100);
  assert.deepEqual(picked().filter((id) => id !== 'd21'), ['d16', 'd17', 'd18', 'd19', 'd20'], 'resting, the last batch stays');
  t.mock.timers.tick(5000);
  assert.deepEqual(picked().filter((id) => id !== 'd21'), ['d16', 'd17', 'd18', 'd19', 'd20']);
  t.mock.timers.tick(5100);
  assert.deepEqual(picked().filter((id) => id !== 'd21'), ids(15), 'after the rest: from the start');
  assert.ok(picked().includes('d21'));
});

test('previews stop: no turns and no timer left', (t) => {
  const { cc, picked } = setup(t, 20);
  cc.setWanted(new Map(ids(20).map((id) => [id, 0.2])));
  cc.setWanted(new Map([['d3', 10]]));
  assert.equal(picked()[0], 'd3');
  assert.equal(cc.timer, null);
  assert.deepEqual(cc.turn.ids, []);
});

test('a preview added or removed mid-round skips nobody', (t) => {
  const { cc, picked } = setup(t, 20);
  cc.setWanted(new Map(ids(18).map((id) => [id, 0.2])));
  assert.deepEqual(picked(), ids(16));
  // d1 goes away and d19, d20 come: the rest of the round is d17, d18, d19, d20.
  cc.setWanted(new Map([...ids(18).slice(1), 'd19', 'd20'].map((id) => [id, 0.2])));
  for (const id of ids(16).slice(1)) cc.frameSeen(id);
  assert.deepEqual(picked(), ['d17', 'd18', 'd19', 'd20']);
});

test('a screen opening mid-batch: the previews cut from the batch get their turn in the next one', (t) => {
  const { cc, picked } = setup(t, 21);
  cc.setWanted(new Map(ids(20).map((id) => [id, 0.2])));
  assert.deepEqual(picked(), ids(16));
  cc.setWanted(new Map([...ids(20).map((id) => [id, 0.2]), ['d21', 10]])); // a screen takes a slot
  assert.deepEqual(picked(), ['d21', ...ids(15)]);
  for (const id of ids(15)) cc.frameSeen(id); // the batch is done without waiting for d16
  assert.deepEqual(picked(), ['d21', 'd16', 'd17', 'd18', 'd19', 'd20']);
});

test('a preview that comes during the rest does not cut the next rest short', (t) => {
  const { cc, picked } = setup(t, 20);
  cc.setWanted(new Map(ids(17).map((id) => [id, 0.2])));
  for (const id of ids(16)) cc.frameSeen(id);
  cc.frameSeen('d17'); // round done: resting
  t.mock.timers.tick(3000);
  cc.setWanted(new Map(ids(18).map((id) => [id, 0.2]))); // d18 comes during the rest: its turn now
  assert.deepEqual(picked(), ['d18']);
  cc.frameSeen('d18'); // that round is done too: a full 10 s rest again
  t.mock.timers.tick(9000);
  assert.deepEqual(picked(), ['d18']);
  t.mock.timers.tick(1100);
  assert.deepEqual(picked(), ids(16));
});

test('all previews done, and later all asked for again: at once, without the rest of a round', (t) => {
  const { cc, picked } = setup(t, 20);
  for (let round = 0; round < 3; round++) {
    const left = new Map(ids(20).map((id) => [id, 0.5]));
    cc.setWanted(new Map(left));
    assert.deepEqual(picked(), ids(16), `round ${round}`);
    for (const id of ids(20)) { cc.frameSeen(id); left.delete(id); cc.setWanted(new Map(left)); } // as the catalog does
    t.mock.timers.tick(1000);
  }
});
