// When the program that looks for the sim is started (injector.mjs): not while capture.dll talks to the host.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Injector } from '../src/injector.mjs';

test('while capture.dll is connected nothing is started to look for the sim; it is again when that ends', async () => {
  const capture = Object.assign(new EventEmitter(), { pids: new Set(), hasPid: (pid) => capture.pids.has(pid) });
  const cfg = { simExe: 'a.exe,b.exe', dataDir: '.', injectorPath: process.execPath, dllPath: process.execPath, autoInject: false };
  const inj = new Injector({ cfg, sim: { status: () => ({}) }, capture });
  let running = null, runs = 0;
  inj.run = async ([, , exe]) => { runs++; return { processes: running && exe === 'b.exe' ? [running] : [] }; };
  await inj.tick();
  assert.deepEqual([inj.state, runs], ['waiting-sim', 2]);
  running = { pid: 7, ours: true };
  await inj.tick();
  assert.deepEqual([inj.state, runs], ['loaded', 4], 'loaded before this host started, and it has not connected yet');
  capture.pids.add(7); capture.emit('hello', { pid: 7 });
  for (let i = 0; i < 5; i++) await inj.tick();
  assert.deepEqual([inj.state, inj.status().pid, runs], ['connected', 7, 4]);
  // The connection ends, and the sim still runs; then it closes; then another one starts.
  capture.pids.clear(); capture.emit('disconnected'); await new Promise(setImmediate);
  assert.deepEqual([inj.state, runs], ['loaded', 6]);
  running = null; await inj.tick();
  assert.deepEqual([inj.state, inj.status().pid], ['waiting-sim', null]);
  running = { pid: 8, ours: false }; await inj.tick();
  assert.deepEqual([inj.state, inj.status().pid], ['manual', 8]);
});
