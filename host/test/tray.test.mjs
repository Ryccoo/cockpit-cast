// What the tray program is told and answers (src/tray.mjs), without the program itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Tray } from '../src/tray.mjs';

const make = () => { const t = new Tray({ exe: 'none', port: 1, getState: () => ({ level: 'idle', lines: [] }) }), sent = []; t.write = (l) => sent.push(l); return { t, sent }; };
const SCREEN = { id: '1', name: 'PFD', normal: 'G1000', page: null, layouts: [{ id: 'far', name: 'Far', fits: false }, { id: 'near', name: 'Near', fits: true }] };

test('the screens of the menu: one line, the layouts that fit first, a dot at what is shown', () => {
  const { t, sent } = make(), fields = () => sent.at(-1).slice('screens '.length).split('\t');
  t.setScreens([SCREEN]);
  assert.deepEqual(fields(), ['s+||PFD', 'i*|1|Normal (G1000)', 'i-|1 near|Near', 'm-|1 far|Far']);
  t.setScreens([{ ...SCREEN }]);
  assert.equal(sent.length, 1, 'nothing new: nothing sent');
  t.setScreens([{ ...SCREEN, normal: null, page: 'near' }]);
  assert.deepEqual(fields().slice(1, 3), ['i-|1|Normal', 'i*|1 near|Near']);
  t.setScreens([{ ...SCREEN, layouts: [] }]);
  assert.deepEqual(fields(), ['s-||PFD'], 'the sim is closed');
});

test('names with a tab, a new line or a | stay one field', () => {
  const { t, sent } = make();
  t.setScreens([{ ...SCREEN, name: 'a\tb\nc|d', layouts: [] }]);
  assert.equal(sent[0], 'screens s-||a b c|d');
});

test('a choice in the menu: the screen and the layout, or none for what it shows normally', () => {
  const { t } = make(), turns = [];
  t.on('turn', (...a) => turns.push(a));
  for (const line of ['turn 1 near', 'turn 1', 'turnip', 'turn 1 my panel']) t.onLine(line);
  assert.deepEqual(turns, [['1', 'near'], ['1', ''], ['1', 'my panel']]);
});

test('a tray program that starts later, or again, gets the screens too', () => {
  const { t, sent } = make();
  t.setScreens([SCREEN]);
  sent.length = 0;
  t.tellAll();
  assert.ok(sent.some((l) => l.startsWith('screens s+||PFD')));
});
