// Formulas of sim values (src/values.mjs) and who gets which (src/valueHub.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { compile, parseRef } from '../src/values.mjs';
import { COMMON_VARS } from '../src/commonVars.mjs';
import { MAX_PER_CLIENT, MAX_READS, ValueHub } from '../src/valueHub.mjs';
import { SIMVARS } from '../src/simvars.mjs';

const calc = (f, values = {}) => compile(f).eval((key) => values[key] ?? 0);

test('sums, comparisons and choices give what people expect', () => {
  for (const [f, out] of [
    ['1 + 2 * 3', 7], ['(1 + 2) * 3', 9], ['-2 * -3', 6], ['10 - 4 - 3', 3], ['2 * 7 % 4', 2], ['.5 + 1.', 1.5],
    ['1 == 1.0000001', 1], ['1 != 2', 1], ['3 <= 3 && 2 < 1', 0], ['0 || 5', 1], ['!0', 1], ['!3', 0],
    ['2 > 1 ? 5 : 6', 5], ['0 ? 1 : 0 ? 2 : 3', 3], ['abs(-4) + min(1, 2) + max(1, 2)', 7],
    ['clamp(12, 0, 10)', 10], ['mod(-10, 360)', 350], ['round(2.5) + floor(2.9) + ceil(2.1)', 8],
  ]) assert.ok(Math.abs(calc(f) - out) < 1e-9, `${f} is ${calc(f)}`);
});

test('dividing by zero gives 0, not an endless number', () => {
  assert.equal(calc('5 / [L:NOT_SET]'), 0);
  assert.equal(calc('5 % 0'), 0);
  assert.equal(calc('mod(5, 0)'), 0);
});

test('sim values: name, index, unit; the same value written differently is read once', () => {
  assert.deepEqual(parseRef('A:General Eng RPM:2 , RPM'), { key: '[GENERAL ENG RPM:2, rpm]', kind: 'sim', name: 'GENERAL ENG RPM:2', unit: 'rpm' });
  assert.deepEqual(parseRef('l:My_Switch'), { key: '[L:My_Switch]', kind: 'local', name: 'L:My_Switch', unit: 'number' });
  assert.deepEqual(parseRef('B:DEICE_PITOT_1'), { key: '[B:DEICE_PITOT_1]', kind: 'input', name: 'DEICE_PITOT_1', unit: 'number' });
  assert.deepEqual(compile('[light nav, bool] + [LIGHT NAV,Bool] + {ias}').refs.map((r) => r.key), ['[LIGHT NAV, bool]', 'ias']);
  assert.equal(calc('[LIGHT NAV, bool] == 1 && {ias} > 60 ? 2 : 0', { '[LIGHT NAV, bool]': 1, ias: 80 }), 2);
});

test('what is not a formula is refused with a reason, and nothing of it runs', () => {
  for (const [f, why] of [
    ['', /empty/], ['  ', /empty/], ['1 +', /too early/], ['(1', /"\)" is missing/], ['1 2', /not understood/], ['[LIGHT NAV', /"\]" is missing/],
    ['{nope}', /not one of/], ['process.exit()', /square brackets/], ['constructor(1)', /not understood/], ['1; 2', /not understood/],
    ['[a"b]', /not a sim variable/], ['[LIGHT NAV, b;ool]', /not a unit/], ['min(1)', /needs 2/], ['1'.padEnd(1001, '1'), /longer/],
    ['('.repeat(100) + '1' + ')'.repeat(100), /inside each other/], ['1' + '+1'.repeat(420), /too long|longer/], ['1 ? 2', /":" is missing/],
  ]) assert.throws(() => compile(f), why, f);
});

test("the editor's list of common values: each is a value that can be shown", () => {
  for (const v of COMMON_VARS) compile(`[${v.name}, ${v.unit}]`);
  assert.equal(new Set(COMMON_VARS.map((v) => v.label)).size, COMMON_VARS.length, 'no name twice');
});

function hub() {
  const source = { wanted: [], values: new Map(), problems: new Map(), setWanted(r) { this.wanted = r.map((x) => x.key); }, value(k) { return this.values.get(k); }, error(k) { return this.problems.get(k) ?? null; } };
  return { source, hub: new ValueHub(source) };
}

test('each value is read once for all screens, and only while a screen shows it', () => {
  const { source, hub: h } = hub(), a = {}, b = { paused: false };
  assert.deepEqual(h.want(a, ['[LIGHT NAV, bool]', '{ias} + 1', 'bad(', '[LIGHT NAV, bool]', 7]), { vars: ['[LIGHT NAV, bool]', '{ias} + 1'], errors: { 'bad(': '"bad" is not understood (sim values go in square brackets)' } });
  h.want(b, ['[LIGHT NAV, bool] * 2', '[L:X]']);
  h.update((c) => !c.paused);
  assert.deepEqual(source.wanted, ['[LIGHT NAV, bool]', '[L:X]']);
  b.paused = true;
  h.update((c) => !c.paused);
  assert.deepEqual(source.wanted, ['[LIGHT NAV, bool]']);
  h.drop(a);
  h.update((c) => !c.paused);
  assert.deepEqual(source.wanted, []);
  b.paused = false;
  h.update((c) => !c.paused);
  source.values.set('[LIGHT NAV, bool]', 1);
  h.frame([]);
  assert.equal(h.get('[LIGHT NAV, bool] * 2'), 2);
});

test('results are new with each sample; a value not read yet is 0', () => {
  const { source, hub: h } = hub(), c = {};
  h.want(c, ['[L:X] + {ias}']);
  const gauges = SIMVARS.map((v) => (v.key === 'ias' ? 90 : 0));
  h.frame(gauges);
  assert.equal(h.get('[L:X] + {ias}'), 90);
  source.values.set('[L:X]', 5);
  assert.equal(h.get('[L:X] + {ias}'), 90, 'the same sample');
  h.frame(gauges);
  assert.equal(h.get('[L:X] + {ias}'), 95);
});

test('a value the sim does not know is told for the formula that uses it; too many are refused', () => {
  const { source, hub: h } = hub(), c = {};
  h.want(c, ['[NO SUCH THING, bool] + 1', '{ias}']);
  source.problems.set('[NO SUCH THING, bool]', 'unknown');
  assert.deepEqual(h.errors(c), { '[NO SUCH THING, bool] + 1': 'unknown' });
  const { vars, errors } = h.want(c, Array.from({ length: MAX_PER_CLIENT + 9 }, (_, i) => `${i}`));
  assert.equal(vars.length, MAX_PER_CLIENT);
  assert.match(errors[`${MAX_PER_CLIENT + 8}`], /more than 1024/);
});

test('a layout full of the switches with the most formulas is still shown whole', async () => {
  await import('../src/components.mjs');
  const { components } = JSON.parse(fs.readFileSync(new URL('../defaults/components.json', import.meta.url))), C = globalThis.CockpitComponents, h = hub().hub;
  for (const c of components) {
    const all = Array.from({ length: 128 }, (_, i) => C.formulas(C.resolve(c, { control: `B:SWITCH_${i}`, event: `K:E${i}` }))).flat();
    assert.deepEqual(h.want({}, all).errors, {}, c.id);
  }
});

test('more sim values than the sim gives at a time: the screens that go without are told, and told when it is over', () => {
  const { source, hub: h } = hub(), a = {}, b = {};
  h.want(a, Array.from({ length: MAX_READS }, (_, i) => `[L:A${i}]`));
  assert.equal(h.update(), false);
  h.want(b, ['[L:LATE]', '[L:A1]']);
  assert.equal(h.update(), true, 'something to tell');
  assert.equal(source.wanted.length, MAX_READS);
  assert.deepEqual(Object.keys(h.errors(b)), ['[L:LATE]']);
  assert.deepEqual(h.errors(a), {});
  h.drop(a);
  assert.equal(h.update(), true);
  assert.deepEqual(h.errors(b), {});
});

test('no number is too large for a screen', () => {
  const { hub: h } = hub(), c = {};
  const big = `1${'0'.repeat(300)}`;
  h.want(c, [big, `-${big}`, `${big} * ${big}`]);
  h.frame([]);
  for (const f of [big, `-${big}`, `${big} * ${big}`]) assert.ok(Math.abs(h.get(f)) <= 1e15, f);
});

test('common values that a key event sets: lever events want 0 to 16383, not percent', () => {
  for (const v of COMMON_VARS.filter((x) => x.set?.includes('{}'))) assert.equal(v.scale !== undefined, v.unit === 'percent', v.label);
  assert.ok(COMMON_VARS.some((v) => v.scale) && !COMMON_VARS.some((v) => v.set?.includes('FLAPS_SET')));
});
