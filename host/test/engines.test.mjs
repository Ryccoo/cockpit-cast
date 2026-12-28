// Engines 2 to 4 (src/simvars.mjs, src/sim.mjs): read beside the other gauge values, never in their way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SIMVARS } from '../src/simvars.mjs';
import { SimMonitor } from '../src/sim.mjs';
import { FakeData } from '../src/fakeData.mjs';

const at = (key) => SIMVARS.findIndex((v) => v.key === key);

test('the values of engines 2 to 4: same variable and unit, another engine; the others keep their places', () => {
  assert.deepEqual([SIMVARS[at('rpm3')].name, SIMVARS[at('oilTemp4')].name], ['GENERAL ENG RPM:3', SIMVARS[at('oilTemp')].name.replace(':1', ':4')]);
  assert.equal(SIMVARS.filter((v) => v.engine).length, 18);
  assert.equal(SIMVARS.findIndex((v) => v.engine), SIMVARS.length - 18, 'after all others: a client goes by the place');
  assert.equal(new Set(SIMVARS.map((v) => v.key)).size, SIMVARS.length);
  for (const v of SIMVARS.filter((x) => x.engine)) assert.match(v.name, new RegExp(`:${v.engine}$`), v.key);
});

test('from the sim: all values in their places, those of the other engines as they were last told', () => {
  const sim = new SimMonitor(), got = [], numbers = (list) => ({ readFloat64: () => list.shift() });
  sim.on('data', (v) => got.push(v));
  const first = SIMVARS.filter((v) => !v.engine).map((_, i) => i + 1), others = SIMVARS.filter((v) => v.engine).map((_, i) => 100 + i);
  sim.onGauges(numbers([...first]));
  assert.deepEqual(got.at(-1), [...first, ...others.map(() => 0)], 'nothing told about the other engines');
  sim.onEngines(numbers([...others]));
  sim.onGauges(numbers([...first]));
  assert.deepEqual(got.at(-1), [...first, ...others]);
  assert.equal(got.length, 2, 'a change of the other engines goes with the next picture');
});

test('the sim is asked for both while a client shows gauges, and told to stop both', () => {
  const sim = new SimMonitor(), asked = [];
  sim.handle = { requestDataOnSimObject: (request, _def, _object, period) => asked.push([request, period]) };
  sim.state.connected = true;
  sim.setDataWanted(true);
  sim.setDataWanted(true);
  sim.setDataWanted(false);
  const [on, off] = [asked[0][1], asked[2][1]], requests = asked.slice(0, 2).map(([r]) => r);
  assert.notEqual(on, off);
  assert.equal(new Set(requests).size, 2);
  assert.deepEqual(asked, [...requests.map((r) => [r, on]), ...requests.map((r) => [r, off])]);
});

test('without a sim: every engine has its own number', () => {
  const fake = new FakeData();
  let v;
  fake.on('data', (d) => (v = d));
  fake.lastT = 0;
  fake.tick();
  const rpm = ['rpm', 'rpm2', 'rpm3', 'rpm4'].map((k) => v[at(k)]);
  assert.ok(rpm.every((x) => x > 0) && new Set(rpm).size === 4, String(rpm));
});
