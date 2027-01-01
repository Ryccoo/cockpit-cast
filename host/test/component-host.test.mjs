// Components from end to end: a real host on its own port (isolated, with the fake cockpit of fakeValues.mjs),
// and screens that show values, press and hold switches, and disappear.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const HOST = fileURLToPath(new URL('../src/index.mjs', import.meta.url));
let proc, port, root, base, output = '';

before(async () => {
  port = await new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
  base = `http://127.0.0.1:${port}`;
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-comp-'));
  const env = { ...process.env, COCKPITCAST_ISOLATED: '1', COCKPITCAST_FAKE_DATA: '1', COCKPITCAST_PORT: String(port), LOCALAPPDATA: path.join(root, 'local'), APPDATA: path.join(root, 'roaming'), ProgramData: path.join(root, 'programdata') };
  delete env.COCKPITCAST_TRAY_PARENT;
  proc = spawn(process.execPath, [HOST], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const s of [proc.stdout, proc.stderr]) s.on('data', (d) => (output += d));
  for (let i = 0; i < 100 && proc.exitCode === null; i++) {
    try { if ((await fetch(`${base}/api/status`)).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`host did not start:\n${output}`);
});
after(async () => {
  proc?.kill();
  await new Promise((r) => (proc?.exitCode !== null ? r() : proc.once('exit', r)));
  fs.rmSync(root, { recursive: true, force: true });
});

/// A screen: next(type, test) is the first message of that type, from now on or not yet looked at, that passes.
async function screen(role = 'local', address = '127.0.0.1') {
  const ws = new WebSocket(`ws://${address}:${port}/ws`), got = [], waiting = [];
  ws.on('message', (d, binary) => {
    if (binary) return;
    const m = JSON.parse(String(d)), w = waiting.findIndex((x) => x.fits(m));
    if (w >= 0) waiting.splice(w, 1)[0].resolve(m);
    else got.push(m);
  });
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const s = {
    ws,
    send: (o) => ws.send(JSON.stringify(o)),
    next: (type, ok = () => true) => {
      const fits = (m) => m.type === type && ok(m), i = got.findIndex(fits);
      if (i >= 0) return Promise.resolve(got.splice(i, 1)[0]);
      return new Promise((resolve, reject) => { waiting.push({ fits, resolve }); setTimeout(() => reject(new Error(`no ${type} within 5 s`)), 5000).unref(); });
    },
    /// The values of these formulas, once they pass.
    async values(formulas, ok) {
      s.send({ type: 'subscribeData', maxHz: 60, vars: formulas });
      const { vars } = await s.next('dataVars', (m) => formulas.every((f) => m.vars.includes(f)));
      const pick = (m) => formulas.map((f) => m.v[vars.indexOf(f)]);
      return pick(await s.next('data', (m) => m.v.length === vars.length && ok(pick(m))));
    },
  };
  s.send({ type: 'hello', client: 'test', role, protocol: 1 });
  return s;
}
const fetchComponents = (s) => { s.send({ type: 'subscribeComponents' }); return s.next('components'); };
const post = async (p, body) => { const r = await fetch(base + p, { method: 'POST', body: Buffer.isBuffer(body) ? body : JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
const lamp = { id: 'test-lamp', name: 'Test lamp', width: 100, height: 100, fields: [{ id: 'v', name: 'Value', kind: 'value', value: '[L:A]' }], parts: [{ type: 'rect', x: 0, y: 0, w: 9, h: 9, bind: { rotate: { v: '$v' } } }], areas: [] };

test('a screen sees the switch it moved; the gauges keep their places in the list', async () => {
  const s = await screen();
  s.send({ type: 'setControl', on: true });
  await s.next('control', (m) => m.enabled);
  assert.deepEqual(await s.values(['[B:DEICE_PITOT_1]', '[B:DEICE_PITOT_1] ? 30 : -30', '{baro}'], (v) => v[2] > 0), [0, -30, 29.92]);
  s.send({ type: 'press', event: 'B:DEICE_PITOT_1:1' });
  assert.deepEqual((await s.values(['[B:DEICE_PITOT_1]', '[B:DEICE_PITOT_1] ? 30 : -30'], (v) => v[0] === 1)), [1, 30]);
  s.send({ type: 'press', event: 'B:NO_SUCH:1' });
  assert.match((await s.next('pressRefused')).message, /no control "NO_SUCH"/);
  s.send({ type: 'subscribeData', maxHz: 30 }); // as display apps before components do
  assert.equal((await s.next('dataVars', (m) => !m.vars.includes('[B:DEICE_PITOT_1]'))).vars[0], 'ias');
  s.ws.close();
});

test('values that do not work are told, and the others still come', async () => {
  const s = await screen();
  s.send({ type: 'subscribeData', maxHz: 60, vars: ['[L:A]', '1 +', '[B:GONE] + 1'] });
  const { vars, info } = await s.next('dataVars');
  assert.deepEqual(vars.slice(-2), ['[L:A]', '[B:GONE] + 1']);
  assert.deepEqual(info.find((v) => v.key === 'gpsToFrom'), { key: 'gpsToFrom', name: 'GPS TO FROM', unit: 'enum' }, 'worked out from another value: the editor names what it is');
  const { errors } = await s.next('dataErrors');
  assert.match(errors['1 +'], /too early/);
  assert.match(errors['[B:GONE] + 1'], /no control "GONE"/);
  s.send({ type: 'subscribeData', maxHz: 60, vars: 'nonsense' });
  await s.next('dataVars');
  s.ws.close();
});

test('a switch held on a screen that disappears comes back', async () => {
  const a = await screen(), b = await screen();
  a.send({ type: 'setControl', on: true });
  a.send({ type: 'hold', id: 'x', down: ['L:STARTER:1'], up: ['L:STARTER:0'] });
  await b.values(['[L:STARTER]'], (v) => v[0] === 1);
  a.ws.terminate();
  await b.values(['[L:STARTER]'], (v) => v[0] === 0);
  b.ws.close();
});

test('a layout that a screen uses is not deleted; putting the ready-made ones back keeps your own', async () => {
  const s = await screen(), now = async () => { const x = await screen(), { layouts } = await x.next('layouts'); x.ws.close(); return layouts; };
  const mine = { id: 'mine', name: 'My panel', width: 500, height: 500, gauges: [] }, screens = [{ id: '1', name: 'One', steam: 'six-pack' }, { id: '2', name: 'Two', steam: 'engine-radios' }];
  await s.next('layouts'); // as it was
  s.send({ type: 'saveLayout', layout: mine });
  s.send({ type: 'setScreens', screens, aircraft: { asobo_tbm930: { 2: { kind: 'layout', id: 'mine' } } } });
  await s.next('screens', (m) => m.perAircraft?.asobo_tbm930);
  s.send({ type: 'deleteLayout', id: 'mine' });
  assert.match((await s.next('error')).message, /^"My panel" is on screen 2 \(asobo_tbm930\): /);
  s.send({ type: 'deleteLayout', id: 'six-pack' });
  assert.match((await s.next('error')).message, /is on screen 1: /);
  // A ready-made one changed, another one deleted: both come back as they came, and the changed one stays too.
  s.send({ type: 'saveLayout', layout: { id: 'six-pack', name: 'Changed', width: 500, height: 500, gauges: [] } });
  s.send({ type: 'deleteLayout', id: 'g1000-mfd-bezel' });
  await s.next('layouts', (m) => !m.layouts.some((l) => l.id === 'g1000-mfd-bezel'));
  s.send({ type: 'restoreLayouts' });
  const back = await s.next('layoutsRestored');
  assert.deepEqual([back.ids, back.copies], [['six-pack', 'g1000-mfd-bezel'], [{ of: 'six-pack', name: 'Changed' }]]);
  const names = Object.fromEntries((await now()).map((l) => [l.id, l.name]));
  assert.deepEqual([names['six-pack'], names['six-pack-2'], names.mine, 'g1000-mfd-bezel' in names], ['Six-pack', 'Changed', 'My panel', true]);
  // No screen has it any more.
  s.send({ type: 'setScreens', screens, aircraft: {} });
  s.send({ type: 'deleteLayout', id: 'mine' });
  for (let n = 0; (await now()).some((l) => l.id === 'mine'); n++) assert.ok(n < 50, 'deleted');
  s.ws.close();
});

test('the list of devices says which screen each one shows', async () => {
  const web = await screen('app'), app = await screen('app'), s = await screen();
  web.send({ type: 'hello', client: 'iPad', device: 'iPad', window: 'browser', shows: 'Left panel', screen: '2', platform: 'web', protocol: 1 });
  app.send({ type: 'hello', client: 'Pi', device: 'Pi', window: 'Window 1', shows: 'screen 1: PFD', protocol: 1 }); // an older one
  s.send({ type: 'subscribeApps' });
  const { list } = await s.next('apps', (m) => ['iPad', 'Pi'].every((n) => m.list.some((a) => a.name === n)));
  assert.deepEqual(['iPad', 'Pi'].map((n) => list.find((a) => a.name === n).screen), ['2', '1']);
  for (const x of [web, app, s]) x.ws.close();
});

test('a component: saved, placed, changed; every screen gets it at once; one in use is not deleted', async () => {
  const s = await screen(), other = await screen();
  s.send({ type: 'subscribeComponents' });
  await s.next('components');
  s.send({ type: 'saveComponent', component: lamp });
  assert.equal((await s.next('componentSaved')).id, 'test-lamp');
  assert.ok((await s.next('components')).components.some((c) => c.id === 'test-lamp'));
  s.send({ type: 'saveLayout', layout: { id: 'p', name: 'Panel', width: 500, height: 500, gauges: [{ id: 'a', type: 'component', x: 0, y: 0, w: 50, h: 50, options: { component: 'test-lamp', values: { v: '[L:B]' } } }] } });
  const def = (m) => m.layouts.find((l) => l.id === 'p')?.gauges[0].options.def;
  assert.equal(def(await other.next('layouts', def)).parts[0].bind.rotate.v, '[L:B]');
  // A field gets another short name while the layout is open somewhere, with the name before.
  const renamed = { ...lamp, fields: [{ ...lamp.fields[0], id: 'w' }], parts: JSON.parse(JSON.stringify(lamp.parts).replaceAll('$v', '$w')) };
  s.send({ type: 'saveComponent', component: renamed, renamed: { v: 'w' } });
  await other.next('layouts', (m) => m.layouts.find((l) => l.id === 'p')?.gauges[0].options.values.w === '[L:B]');
  s.send({ type: 'saveLayout', layout: { id: 'p', name: 'Panel', width: 500, height: 500, gauges: [{ id: 'a', type: 'component', x: 0, y: 0, w: 50, h: 50, options: { component: 'test-lamp', values: { v: '[L:C]' } } }] } });
  await other.next('layouts', (m) => def(m)?.parts[0].bind.rotate.v === '[L:C]');
  s.send({ type: 'saveComponent', component: { ...lamp, width: 200 } });
  await other.next('layouts', (m) => def(m)?.width === 200);
  s.send({ type: 'deleteComponent', id: 'test-lamp' });
  assert.match((await s.next('error')).message, /is on "Panel"/);
  s.send({ type: 'saveComponent', component: { ...lamp, parts: [{ type: 'x' }] } });
  assert.match((await s.next('error')).message, /not saved: part 1: unknown part/);
  s.send({ type: 'deleteLayout', id: 'p' });
  s.send({ type: 'deleteComponent', id: 'test-lamp' });
  await s.next('components', (m) => !m.components.some((c) => c.id === 'test-lamp'));
  // One that came with CockpitCast: changed, deleted, and put back as it came.
  const { components, readyMade } = await fetchComponents(s), came = components.find((c) => c.id === 'knob');
  assert.equal(readyMade.knob, 'same');
  s.send({ type: 'saveComponent', component: { ...came, name: 'Mine' } });
  await s.next('components', (m) => m.readyMade.knob === 'changed');
  s.send({ type: 'deleteComponent', id: 'knob' });
  await s.next('components', (m) => m.readyMade.knob === 'deleted');
  s.send({ type: 'restoreComponents', ids: ['knob', 'nope'] });
  assert.deepEqual((await s.next('components', (m) => m.readyMade.knob === 'same')).components.find((c) => c.id === 'knob'), came);
  s.ws.close();
  other.ws.close();
});

const lanAddress = Object.values(os.networkInterfaces()).flat().find((i) => i?.family === 'IPv4' && !i.internal)?.address;
test('from another computer: messages that are not what they should be do not end the host, and components stay as they are', { skip: !lanAddress && 'no network address' }, async () => {
  const far = await screen('app', lanAddress);
  for (const m of [{ type: 'hold', id: 'a', down: [{ toString: 1 }], up: [] }, { type: 'press', event: { toString: 1 } }, { type: 'press', event: [{ toString: 1 }] }, { type: { toString: 1 } }, { type: 'saveComponent' }, { type: 'subscribeData', vars: { length: -1 } }, { type: 'release' }, null, 7, 'x']) far.send(m);
  far.send({ type: 'saveComponent', component: lamp });
  far.send({ type: 'deleteComponent', id: 'knob' });
  far.send({ type: 'restoreComponents', ids: ['knob'] });
  for (let i = 0; i < 4; i++) assert.match((await far.next('error', (m) => /components/.test(m.message))).message, /only on the sim PC/);
  const { components } = await fetchComponents(far);
  assert.ok(components.some((c) => c.id === 'knob') && !components.some((c) => c.id === 'test-lamp'));
  assert.ok((await fetch(`${base}/api/status`)).ok);
  far.ws.close();
});

test('finding a switch by moving it: told only to who asked, and only while they are there', async () => {
  const a = await screen(), b = await screen();
  a.send({ type: 'setControl', on: true });
  a.send({ type: 'recordControls', on: true });
  await b.next('control', (m) => m.enabled);
  await a.values(['[L:A]'], () => true); // its messages have all arrived
  b.send({ type: 'press', event: 'B:LIGHTING_LANDING_1:1' });
  const { kind, name, key, was, value } = await a.next('recorded');
  assert.deepEqual({ kind, name, key, was, value }, { kind: 'control', name: 'LIGHTING_LANDING_1', key: '[B:LIGHTING_LANDING_1]', was: 0, value: 1 });
  const none = Symbol('none');
  assert.equal(await Promise.race([b.next('recorded').catch(() => none), new Promise((r) => setTimeout(() => r(none), 200))]), none);
  a.ws.close();
  b.ws.close();
});

test('the editor: what the cockpit has, a check, pictures, and files', async () => {
  const v = await (await fetch(`${base}/api/cockpit-values`)).json();
  assert.ok(v.controls.some((c) => c.name === 'FUEL_SELECTOR_1' && c.value === 1));
  assert.ok(v.common.length > 100);
  assert.deepEqual((await post('/api/check-component', { component: lamp, values: { v: '1 +' } })).problems.length, 1);
  assert.match((await post('/api/check-component', { component: {} })).error, /component id/);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const { asset } = await post('/api/asset', png);
  const r = await fetch(`${base}/asset/${asset}`);
  assert.equal(r.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), png);
  assert.equal((await fetch(`${base}/asset/..%2flayouts.json`)).status, 404);
  assert.match((await post('/api/asset', Buffer.from('<svg>'))).error, /only PNG/);
  assert.match((await post('/api/asset', Buffer.alloc(4 * 1024 * 1024 + 1))).error, /too large/);
  const { components } = await post('/api/import', { cockpitcast: 1, components: [{ ...lamp, id: 'given' }] });
  assert.deepEqual(components, ['given']);
  assert.equal((await post('/api/export', { components: ['given'] })).components[0].id, 'given');
});
