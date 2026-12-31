// Engines 2 to 4 (src/simvars.mjs, src/sim.mjs): read beside the other gauge values, never in their way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SIMVARS, ENGINE_KEYS } from '../src/simvars.mjs';
import { SimMonitor } from '../src/sim.mjs';
import { FakeData } from '../src/fakeData.mjs';

const at = (key) => SIMVARS.findIndex((v) => v.key === key);

test('the values of engines 2 to 4: same variable and unit, another engine; the others keep their places', () => {
  assert.deepEqual([SIMVARS[at('rpm3')].name, SIMVARS[at('oilTemp4')].name], ['GENERAL ENG RPM:3', SIMVARS[at('oilTemp')].name.replace(':1', ':4')]);
  assert.deepEqual([SIMVARS[at('torque2')].name, SIMVARS[at('propPct4')].name], ['TURB ENG MAX TORQUE PERCENT:2', 'PROP MAX RPM PERCENT:4']);
  const others = SIMVARS.filter((v) => v.engine), all = 3 * ENGINE_KEYS.length;
  assert.equal(others.length, all);
  assert.equal(SIMVARS.findIndex((v) => v.engine), SIMVARS.length - all, 'after all others: a client goes by the place');
  assert.equal(new Set(SIMVARS.map((v) => v.key)).size, SIMVARS.length);
  for (const v of others) assert.match(v.name, new RegExp(`:${v.engine}$`), v.key);
});

test('the editor offers another engine for the same values', () => {
  const page = fs.readFileSync(new URL('../public/editor.html', import.meta.url), 'utf8');
  const listed = [...page.match(/const ENGINE_KEYS = \[(.*?)\]/)[1].matchAll(/'(\w+)'/g)].map((m) => m[1]);
  assert.deepEqual([...listed].sort(), [...ENGINE_KEYS].sort());
  const known = new RegExp(`^(${listed.join('|')})([2-4])?$`);
  for (const v of SIMVARS) assert.equal(known.exec(v.key)?.[2], v.engine && String(v.engine), v.key);
});

/// What the sim sends for these values, in the order it was asked for them: value(v) for each.
const FIRST = SIMVARS.filter((v) => !v.engine), OTHERS = SIMVARS.filter((v) => v.engine);
const sent = (list, value) => { const left = list.map(value); return { readFloat64: () => (left.length ? left.shift() : assert.fail('read more than was sent')) }; };
/// A value of its own for each variable (not for those that are worked out).
const own = (v) => 1 + SIMVARS.indexOf(v);
const plain = SIMVARS.filter((v) => !v.from);

test('from the sim: all values in their places, those of the other engines as they were last told', () => {
  const sim = new SimMonitor(), got = [];
  sim.on('data', (v) => got.push(v));
  sim.onGauges(sent(FIRST, own));
  for (const v of plain) assert.equal(got.at(-1)[SIMVARS.indexOf(v)], v.engine ? 0 : own(v), `${v.key}: nothing told about the other engines`);
  sim.onEngines(sent(OTHERS, own));
  sim.onGauges(sent(FIRST, own));
  for (const v of plain) assert.equal(got.at(-1)[SIMVARS.indexOf(v)], own(v), v.key);
  assert.equal(got.length, 2, 'a change of the other engines goes with the next picture');
});

test('values the sim does not know are 0, and do not move the others', () => {
  const sim = new SimMonitor(), got = [], missing = ['map', 'gpsCdi', 'torque3'].map((k) => SIMVARS[at(k)]);
  sim.on('data', (v) => got.push(v));
  missing.forEach((v, i) => sim.defSendIds.set(100 + i, v));
  for (const id of [100, 101, 102, 999]) sim.onException({ exception: 7, sendId: id }); // (999: about something else)
  sim.onEngines(sent(OTHERS.filter((v) => !missing.includes(v)), own));
  sim.onGauges(sent(FIRST.filter((v) => !missing.includes(v)), own));
  for (const v of plain) assert.equal(got.at(-1)[SIMVARS.indexOf(v)], missing.includes(v) ? 0 : own(v), v.key);
  // Another connection: a newer sim, say, that knows those, but not another one. The ids of the old one count no more.
  const asked = [];
  sim.defineGauges({ addToDataDefinition: (group, name, unit) => 200 + asked.push({ group, name, unit }) });
  const vsi = SIMVARS[at('vs')], [mine, others] = [FIRST, OTHERS].map((l) => asked.filter((_, i) => l.includes(SIMVARS[i])).map((a) => a.group));
  assert.deepEqual([new Set(mine).size, new Set(others).size, mine[0] === others[0]], [1, 1, false], 'the other engines are asked for on their own');
  sim.onException({ exception: 7, sendId: 100 });
  sim.onException({ exception: 7, sendId: 201 + asked.findIndex((a) => a.name === vsi.name) });
  sim.onGauges(sent(FIRST.filter((v) => v !== vsi), own));
  for (const v of plain) assert.equal(got.at(-1)[SIMVARS.indexOf(v)], v === vsi || v.engine ? 0 : own(v), `${v.key}: connected again`);
});

test('the GPS: to or from by the side the waypoint is on; no route without a distance, whatever else it says', () => {
  const told = (values) => {
    const sim = new SimMonitor();
    let v;
    sim.on('data', (d) => (v = d));
    sim.onGauges(sent(FIRST, ({ key }) => values[key] ?? 0));
    return [v[at('gpsHasNav')], v[at('gpsToFrom')]];
  };
  const on = { gpsHasNav: 1, gpsDist: 12, gpsObs: 5 }; // (gpsToFrom is read as the bearing to the waypoint)
  assert.deepEqual(told({ ...on, gpsToFrom: 6 }), [1, 1], 'ahead');
  assert.deepEqual(told({ ...on, gpsToFrom: 290 }), [1, 1], 'ahead, across north');
  assert.deepEqual(told({ ...on, gpsToFrom: 185 }), [1, 2], 'behind');
  assert.deepEqual(told({ ...on, gpsHasNav: 0 }), [0, 0], 'no flight plan, an old distance');
  assert.deepEqual(told({ gpsHasNav: 1 }), [0, 0], 'a flight plan of the sim that the GPS in the cockpit does not have');
});

test('what the CDI of the cockpit shows: the GPS only where there is one', () => {
  for (const [drives, fitted, expected] of [[1, 1, 1], [0, 1, 0], [1, 0, 0], [0, 0, 0]]) {
    const sim = new SimMonitor();
    let v;
    sim.on('data', (d) => (v = d));
    sim.onGauges(sent(FIRST, ({ key }) => ({ gpsDrives: drives, gpsFitted: fitted }[key] ?? 0)));
    assert.equal(v[at('gpsDrives')], expected, `${drives} ${fitted}`);
  }
});

test('no turbine: an ITT of 0, not of absolute zero', () => {
  const sim = new SimMonitor();
  let v;
  sim.on('data', (d) => (v = d));
  sim.onEngines(sent(OTHERS, ({ key }) => (key === 'itt2' ? 640 : -273.15)));
  sim.onGauges(sent(FIRST, () => -273.15));
  assert.deepEqual([v[at('itt')], v[at('itt2')], v[at('itt3')]], [0, 640, 0]);
});

test('the sim is asked for both while a client shows gauges, and told to stop both', () => {
  const sim = new SimMonitor(), asked = [], skips = [];
  sim.handle = { requestDataOnSimObject: (request, _def, _object, period, _flags, _origin, skip) => { asked.push([request, period]); skips.push(skip); } };
  sim.state.connected = true;
  sim.setDataWanted(60);
  sim.setDataWanted(60);
  sim.setDataWanted(0);
  const [on, off] = [asked[0][1], asked[2][1]], requests = asked.slice(0, 2).map(([r]) => r);
  assert.notEqual(on, off);
  assert.equal(new Set(requests).size, 2);
  assert.deepEqual(asked, [...requests.map((r) => [r, on]), ...requests.map((r) => [r, off])]);
  // No client shows a value, but one may in a moment: only now and then, and every frame as soon as one does.
  skips.length = 0;
  sim.setDataWanted(2);
  sim.setDataWanted(60);
  assert.deepEqual(asked.slice(4).map(([, p]) => p), [on, on, on, on]);
  assert.deepEqual(skips, [14, 14, 0, 0]);
});

test('without a sim: every engine has its own number', () => {
  const fake = new FakeData();
  let v;
  fake.on('data', (d) => (v = d));
  fake.lastT = 0;
  fake.tick();
  for (const key of ENGINE_KEYS) {
    const all = [key, key + 2, key + 3, key + 4].map((k) => v[at(k)]);
    assert.ok(all.every((x) => x > 0) && new Set(all).size === 4, `${key}: ${all}`);
  }
});
