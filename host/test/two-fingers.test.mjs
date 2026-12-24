// Two fingers on a screen in the browser (public/two-fingers.js): a tap opens the menu, a pinch zooms.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../public/two-fingers.js';

/// Plays fingers: ['down', id, x, t, onKey] | ['move', id, x] | ['up', id, t] | ['cancel', id]. All at y 0.
function play(...events) {
  const two = new globalThis.TwoFingers(), out = [];
  for (const [kind, id, a, b, c] of events) {
    if (kind === 'down' && two.down(id, a, 0, b, c)) out.push('two');
    if (kind === 'move') { const n = two.move(id, a, 0); if (n) out.push(n); }
    if (kind === 'up' && two.up(id, a)) out.push('menu');
    if (kind === 'cancel') two.cancel(id);
  }
  return { out, two };
}
const both = [['down', 1, 100, 0], ['down', 2, 300, 60]];

test('a short tap with two fingers opens the menu once both are up, in any order', () => {
  assert.deepEqual(play(...both).out, ['two']);
  assert.deepEqual(play(...both, ['up', 1, 150]).out, ['two']);
  assert.deepEqual(play(...both, ['up', 1, 150], ['up', 2, 180]).out, ['two', 'menu']);
  assert.deepEqual(play(...both, ['move', 1, 112], ['move', 2, 290], ['up', 2, 150], ['up', 1, 180]).out, ['two', 'menu']);
});

test('fingers that move are a pinch: steps in and out, never the menu', () => {
  const up = [['up', 1, 500], ['up', 2, 500]];
  assert.deepEqual(play(...both, ['move', 2, 380], ['move', 2, 381], ['move', 2, 500], ...up).out, ['two', 1, 1]);
  assert.deepEqual(play(...both, ['move', 2, 380], ['move', 2, 300], ...up).out, ['two', 1, -1]); // and back
  assert.deepEqual(play(...both, ['move', 1, 220], ...up).out, ['two', -2]); // 80 apart: as near as counts
  assert.deepEqual(play(...both, ['move', 1, 299], ...up).out, ['two', -2]);
  assert.deepEqual(play(...both, ['move', 1, 130], ['move', 2, 330], ...up).out, ['two']); // both the same way
});

test('fingers close together do not zoom when they tremble', () => {
  assert.deepEqual(play(['down', 1, 100, 0], ['down', 2, 130, 20], ['move', 2, 145], ['move', 1, 95], ['up', 1, 200], ['up', 2, 200]).out, ['two', 'menu']);
});

test('no menu: too slow, a third finger, another finger while they lift, or one the system took', () => {
  assert.deepEqual(play(['down', 1, 0, 0], ['down', 2, 200, 350], ['up', 1, 400], ['up', 2, 400]).out, []);
  assert.deepEqual(play(...both, ['up', 1, 1100], ['up', 2, 1100]).out, ['two']);
  assert.deepEqual(play(...both, ['down', 3, 500, 90], ['move', 2, 900], ['up', 1, 150], ['up', 2, 150], ['up', 3, 150]).out, ['two']);
  assert.deepEqual(play(...both, ['up', 1, 150], ['down', 3, 500, 160], ['up', 2, 180], ['up', 3, 190]).out, ['two']);
  assert.deepEqual(play(...both, ['cancel', 1], ['up', 2, 150]).out, ['two']);
});

test('they press nothing until all are up; the next fingers count again', () => {
  const { two } = play(...both, ['down', 3, 500, 90], ['up', 1, 150], ['up', 2, 150]);
  assert.equal(two.active, true);
  two.up(3, 160);
  assert.equal(two.active, false);
  assert.equal(two.down(4, 0, 0, 5000), false);
  assert.equal(two.active, false);
  assert.equal(two.down(5, 200, 0, 5050), true);
});

test('a finger on a key or knob, first or second: each finger counts for itself', () => {
  for (const [first, second] of [[true, false], [false, true]]) {
    const { out, two } = play(['down', 1, 0, 0, first], ['down', 2, 200, 40, second], ['move', 2, 500], ['down', 3, 300, 60]);
    assert.deepEqual(out, []);
    assert.equal(two.active, false);
  }
});

test('a finger it never saw changes nothing', () => {
  const { out, two } = play(['move', 9, 5], ['up', 9, 5], ['cancel', 9], ...both, ['up', 9, 100]);
  assert.deepEqual(out, ['two']);
  assert.equal(two.active, true);
});
