// The sim's tablet (host/src/efb.mjs): when it is popped out, and what happens
// to the window.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Efb } from '../src/efb.mjs';
import { HookServer } from '../src/hookServer.mjs';

const settle = () => new Promise((r) => setImmediate(r));

function setup(t, { inFlight = true, tool } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-efb-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const hook = Object.assign(new EventEmitter(), { sent: null, isEfb: (id) => id === 'efb', setEfb: (m) => { hook.sent = m; } });
  const sim = Object.assign(new EventEmitter(), { inFlight, status: () => ({ inFlight: sim.inFlight }) });
  const captureConfig = Object.assign(new EventEmitter(), { local: new Map(), video: new Map(), wanted: new Map() });
  const calls = [];
  const windowTool = async (args) => { calls.push(args.join(' ')); return tool ? tool(calls.length) : { ok: true, window: 77 }; };
  const devices = new Set();
  const make = () => new Efb({ dataDir, hook, sim, captureConfig, windowTool, devices: () => devices });
  const watch = (kind, fps) => {
    if (kind === 'devices') { devices.clear(); if (fps) devices.add('efb'); }
    else captureConfig[kind] = new Map(fps ? [['efb', fps]] : []); captureConfig.emit('change'); };
  return { efb: make(), make, hook, sim, calls, watch };
}
const popped = { external: true, popped: true, w: 1104, h: 1470 };

test('popped out while a screen or device shows it, not for previews; back after a pause', (t) => {
  const { efb, hook, watch } = setup(t);
  efb.setPopOut(true);
  watch('wanted', 10); // the editor
  assert.equal(hook.sent.popOut, false);
  for (const kind of ['devices', 'video', 'local']) {
    watch(kind, 30);
    assert.deepEqual(hook.sent, { popOut: true }, kind);
    watch(kind, 0);
    assert.equal(hook.sent.popOut, true, 'a device that reconnects changes nothing');
    t.mock.timers.tick(5000);
    assert.equal(hook.sent.popOut, false);
  }
});

test('the pop-out is off by default, kept once set, and only opened in a flight', (t) => {
  const { efb, make, hook, sim, watch } = setup(t, { inFlight: false });
  assert.equal(efb.popOut, false);
  efb.setPopOut(true);
  assert.equal(make().popOut, true);
  watch('video', 30);
  assert.equal(hook.sent.popOut, false);
  sim.inFlight = true;
  sim.emit('status');
  assert.equal(hook.sent.popOut, true);
});

test('our pop-out: made large and minimized once, closed when nobody shows the EFB', async (t) => {
  const { efb, hook, calls, watch } = setup(t);
  efb.setPopOut(true);
  watch('video', 30);
  hook.emit('efb', popped);
  await settle();
  hook.emit('efb', { ...popped, w: 1536, h: 2048 });
  await settle();
  assert.deepEqual(calls, ['--size 1104x1470 --to 1536x2048']);
  watch('video', 0);
  t.mock.timers.tick(5000);
  await settle();
  assert.equal(calls[1], '--size 1536x2048 --window 77 --close');
  assert.equal(calls.length, 2);
});

test('the size of apps: kept, only a known one, and an open pop-out changes at once', async (t) => {
  const { efb, make, hook, calls, watch } = setup(t);
  assert.equal(efb.status().apps, 'small');
  efb.setPopOut(true);
  watch('video', 30);
  hook.emit('efb', popped);
  await settle();
  hook.emit('efb', { ...popped, w: 1536, h: 2048 });
  efb.setApps('large');
  await settle();
  hook.emit('efb', { ...popped, w: 768, h: 1024 });
  await settle();
  for (const wrong of ['huge', 'constructor', ['medium'], null, undefined, 2]) efb.setApps(wrong);
  efb.setApps('large'); // as it is
  await settle();
  assert.deepEqual(calls, ['--size 1104x1470 --to 1536x2048', '--size 1536x2048 --window 77 --to 768x1024']);
  assert.deepEqual(make().status(), { popOut: true, apps: 'large' });
  efb.setPopOut(false);
  await settle();
  assert.match(calls.at(-1), /--window 77 --close/);
  assert.deepEqual(make().status(), { popOut: false, apps: 'large' });
});

test('another size of apps while the pop-out is being sized: it gets that one next', async (t) => {
  let done;
  const { efb, hook, calls, watch } = setup(t, { tool: (n) => (n === 1 ? new Promise((r) => (done = r)) : { ok: true, window: 77 }) });
  efb.setPopOut(true);
  watch('video', 30);
  hook.emit('efb', popped);
  efb.setApps('medium');
  done({ ok: true, window: 77 });
  await settle();
  t.mock.timers.tick(1000);
  await settle();
  assert.deepEqual(calls, ['--size 1104x1470 --to 1536x2048', '--size 1104x1470 --window 77 --to 1104x1472']);
  t.mock.timers.tick(20_000);
  await settle();
  assert.equal(calls.length, 2);
});

test('settings from before the size of apps, or changed by hand: small', (t) => {
  const { efb, make } = setup(t);
  for (const text of ['{"popOut":true}', '{"popOut":true,"apps":"giant"}', '{"popOut":true,"apps":["large"]}']) {
    fs.writeFileSync(efb.saved.file, text);
    assert.deepEqual(make().status(), { popOut: true, apps: 'small' }, text);
  }
});

test('a pop-out on its side keeps its direction in every size', async (t) => {
  const { efb, hook, calls, watch } = setup(t);
  efb.setPopOut(true);
  efb.setApps('medium');
  watch('video', 30);
  hook.emit('efb', { ...popped, w: 1470, h: 1104 });
  await settle();
  assert.deepEqual(calls, ['--size 1470x1104 --to 1472x1104']);
});

test('a pop-out the user opened is left alone', async (t) => {
  const { efb, hook, calls, watch } = setup(t);
  efb.setPopOut(true);
  watch('video', 30);
  hook.emit('efb', { ...popped, popped: false });
  watch('video', 0);
  t.mock.timers.tick(5000);
  await efb.close();
  assert.deepEqual(calls, []);
});

test('the window is not found at first: tried again; the setting off or the host stopping closes it', async (t) => {
  const { efb, hook, calls, watch } = setup(t, { tool: (n) => (n === 1 ? { ok: false, error: 'no window' } : { ok: true, window: 77 }) });
  efb.setPopOut(true);
  watch('video', 30);
  hook.emit('efb', popped);
  await settle();
  t.mock.timers.tick(1000);
  await settle();
  assert.equal(calls.length, 2);
  efb.setPopOut(false);
  await settle();
  assert.match(calls[2], /--close/);
  assert.equal(hook.sent.popOut, false);
  efb.setPopOut(true);
  hook.emit('efb', popped);
  await settle();
  await efb.close();
  assert.match(calls.at(-1), /--close/);
});

test('a window that is never found: tried again more slowly, however often other things change', async (t) => {
  const { efb, hook, calls, watch } = setup(t, { tool: () => ({ ok: false, error: 'no window' }) });
  efb.setPopOut(true);
  watch('video', 30);
  hook.emit('efb', popped);
  await settle();
  for (let s = 0; s < 30; s++) {
    for (let i = 0; i < 5; i++) watch('video', 30 - (i % 2));
    t.mock.timers.tick(1000);
    await settle();
  }
  assert.ok(calls.length >= 4 && calls.length <= 7, `${calls.length} calls in 30 s`);
});

test('quitting while the window is being resized still closes it', async (t) => {
  let done;
  const { efb, hook, calls, watch } = setup(t, { tool: (n) => (n === 1 ? new Promise((r) => (done = r)) : { ok: true, window: 77 }) });
  efb.setPopOut(true);
  watch('video', 30);
  hook.emit('efb', popped);
  const closed = efb.close();
  done({ ok: true, window: 77 });
  await closed;
  assert.match(calls.at(-1), /--window 77 --close/);
});

test('quitting while the pop-out is still opening waits for it a moment, and closes it', async (t) => {
  const { efb, hook, calls, watch } = setup(t);
  efb.setPopOut(true);
  watch('video', 30);
  const closed = efb.close();
  await settle();
  t.mock.timers.tick(700);
  hook.emit('efb', popped);
  await closed;
  assert.match(calls.at(-1), /--close/);
});

test('quitting while a pop-out never opens goes on', async (t) => {
  const { efb, calls, watch } = setup(t);
  efb.setPopOut(true);
  watch('video', 30);
  const closed = efb.close();
  await settle();
  t.mock.timers.tick(2000);
  await closed;
  assert.deepEqual(calls, []);
});

test('a pop-out that goes away while it is being sized: the next one is sized too', async (t) => {
  let done;
  const { efb, hook, calls, watch } = setup(t, { tool: (n) => (n === 1 ? new Promise((r) => (done = r)) : { ok: true, window: 88 }) });
  efb.setPopOut(true);
  watch('video', 30);
  hook.emit('efb', popped);
  hook.emit('efb', { external: false, popped: false, w: 468, h: 696 });
  hook.emit('efb', popped);
  done({ ok: true, window: 77 });
  await settle();
  t.mock.timers.tick(1000);
  await settle();
  assert.deepEqual(calls, Array(2).fill('--size 1104x1470 --to 1536x2048'));
});

test('a sim event while CockpitCast quits does not keep the window', async (t) => {
  let done;
  const { efb, hook, sim, calls, watch } = setup(t, { tool: (n) => (n === 1 ? new Promise((r) => (done = r)) : { ok: true, window: 77 }) });
  efb.setPopOut(true);
  watch('video', 30);
  hook.emit('efb', popped);
  const closed = efb.close();
  sim.emit('status');
  done({ ok: true, window: 77 });
  await closed;
  assert.match(calls.at(-1), /--close/);
  assert.deepEqual(hook.sent, { popOut: false }); // so the page pops out again for the next host
});

// A hook server and the sim's pages connected to it: what each is told about the EFB and about touches.
function hookPages(t) {
  const server = new HookServer({ registry: Object.assign(new EventEmitter(), { hookTable: () => ({}), ids: () => ['efb', 'other'] }) });
  t.after(() => server.close());
  const page = () => {
    const ws = Object.assign(new EventEmitter(), { efb: [], touches: [], terminate() {}, send: (m) => {
      const j = JSON.parse(m);
      if (j.type === 'efb') ws.efb.push(j.popOut);
      if (j.type === 'pointer') ws.touches.push(j.kind);
      if (j.type === 'zoom') ws.touches.push(j.steps);
    } });
    server.onPage(ws, { socket: { remoteAddress: '127.0.0.1' } });
    const say = (m) => ws.emit('message', Buffer.from(JSON.stringify(m)), false);
    return { ws, say, holds: (...displays) => say({ type: 'layout', displays: displays.map((d) => ({ read: {}, ...d })) }) };
  };
  return { server, page };
}

test('two pages show an EFB: the popped out one counts, and only the page that holds the display is told', (t) => {
  const { server, page } = hookPages(t), states = [];
  server.on('efb', (s) => states.push(s));
  const a = page(), b = page();
  a.holds({ id: 'efb' });
  b.holds({ id: 'other' });
  server.setEfb({ popOut: true }, ['efb']);
  assert.equal(a.ws.efb.at(-1), true);
  assert.deepEqual(b.ws.efb, [false]);
  a.say({ type: 'efb', external: true, popped: true, w: 1104, h: 1470 });
  b.say({ type: 'efb', external: false, popped: false, w: 468, h: 696 });
  assert.equal(states.at(-1).popped, true);
  a.ws.emit('close');
  assert.deepEqual(states.at(-1), { external: false, popped: false, w: 468, h: 696 });
});

test('two pages hold the same display: one of them is popped out and touched, the other after it is gone', (t) => {
  const { server, page } = hookPages(t);
  const a = page(), b = page();
  for (const p of [a, b]) p.holds({ id: 'efb', touch: true });
  server.setEfb({ popOut: true }, ['efb']);
  assert.deepEqual([a.ws.efb.at(-1), b.ws.efb.at(-1)], [true, false]);
  server.sendPointer('efb', { kind: 'down', x: 0, y: 0 });
  a.holds({ id: 'efb' }); // stops taking touches meanwhile: the finger still comes off
  server.sendPointer('efb', { kind: 'up', x: 0, y: 0 });
  assert.deepEqual([a.ws.touches, b.ws.touches], [['down', 'up'], []]);
  assert.equal(server.sendZoom('other', { steps: 1, x: 0, y: 0 }), false);
  server.sendZoom('efb', { steps: 2, x: 0, y: 0 });
  assert.deepEqual([a.ws.touches.length, b.ws.touches.splice(0)], [2, [2]]);
  server.sendPointer('efb', { kind: 'down', x: 0, y: 0 }); // b now: a does not take touches
  server.sendPointer('efb', { kind: 'up', x: 0, y: 0 });
  a.holds({ id: 'efb', touch: true });
  server.sendPointer('efb', { kind: 'down', x: 0, y: 0 });
  a.ws.emit('close');
  assert.equal(b.ws.efb.at(-1), true);
  assert.equal(server.sendPointer('efb', { kind: 'up', x: 0, y: 0 }), false); // b had no finger down
  assert.deepEqual(b.ws.touches, ['down', 'up']);
});

test('a page that connects again is told nothing about the EFB before it said what it holds', (t) => {
  const { server, page } = hookPages(t);
  server.setEfb({ popOut: true }, ['efb']);
  const a = page();
  assert.deepEqual(a.ws.efb, []); // "no pop-out" now and "pop out" later would open a window the person closed
  a.holds({ id: 'efb' });
  assert.deepEqual(a.ws.efb, [true]);
});
