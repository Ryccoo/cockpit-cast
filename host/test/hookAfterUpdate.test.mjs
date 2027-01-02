// The hook after an update without Setup (HookSetup.afterUpdate): every sim that has ours gets the new one, no other.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HookSetup } from '../src/hookSetup.mjs';

function setup(installed, fails = '', running = '') {
  const h = new HookSetup({ cfg: { root: 'x' }, hook: {}, version: '2.0.0' });
  const runs = [];
  h.status = async (id) => ({ installedVersion: installed[id] ?? null, simRunning: id === running });
  h.run = async (script, args) => { runs.push([script, ...args].join(' ')); return { code: args.includes(fails) ? 1 : 0, out: 'what it said' }; };
  return { h, runs };
}

test('only the sims that have the hook get the new one', async () => {
  for (const [installed, wanted] of [
    [{}, []],
    [{ 2024: '1.0.0' }, ['setup-hook.mjs --sim 2024']],
    [{ 2020: '1.0.0' }, ['setup-hook.mjs --sim 2020']],
    [{ 2024: '1.0.0', 2020: '0.9.0' }, ['setup-hook.mjs --sim 2024', 'setup-hook.mjs --sim 2020']],
    [{ 2024: '2.0.0', 2020: '0.9.0' }, ['setup-hook.mjs --sim 2020']], // (2024 has the new one already)
  ]) {
    const { h, runs } = setup(installed);
    await h.afterUpdate();
    assert.deepEqual(runs.sort(), wanted.sort());
  }
});

test('a hook that could not be updated is shown in the Sim add-on section, and the other sim still gets its own', async () => {
  const { h, runs } = setup({ 2024: '1.0.0', 2020: '1.0.0' }, '2024');
  await h.afterUpdate();
  assert.equal(runs.length, 2);
  assert.equal(h.last.ok, false);
  assert.equal(h.last.output, 'what it said');
});

test('the files of a sim that runs are left alone, and nothing else is done to the hook meanwhile', async () => {
  const { h, runs } = setup({ 2024: '1.0.0', 2020: '1.0.0' }, '', '2024');
  const done = h.afterUpdate();
  await assert.rejects(h.reinstall('', '2024'), /already running/);
  await done;
  assert.deepEqual(runs, ['setup-hook.mjs --sim 2020']);
  assert.equal(h.last.output, 'MSFS 2024 is running.');
  assert.equal(h.busy, false);
});

test('the sim that runs is named, whichever it is', async () => {
  const { h } = setup({});
  for (const [exe, label] of [['FlightSimulator2024.exe', 'MSFS 2024'], ['FlightSimulator.exe', 'MSFS 2020'], ['notepad.exe', null]]) {
    h.simRunning = async (sim) => sim.exe === exe;
    assert.equal(await h.runningSim(), label);
  }
});
