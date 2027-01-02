// Updates without Setup (host/src/updateFolder.mjs, and the choice in updater.mjs): the new folder next to the
// installed one. The swap itself is in tray/src/tray.cpp.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { MARK, ZIP, makeNewFolder, newFolder, oldFolder, whyNotSwap, zipFiles } from '../src/updateFolder.mjs';
import { Updater } from '../src/updater.mjs';

/// A zip with these files ({ name: text }), packed or stored, as zip programs make them.
function makeZip(files, { slash = '/' } = {}) {
  const parts = [], dir = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text), n = Buffer.from(name.replaceAll('/', slash));
    const method = raw.length > 20 ? 8 : 0, data = method ? zlib.deflateRawSync(raw) : raw;
    const local = Buffer.alloc(30), entry = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(method, 8); local.writeUInt16LE(n.length, 26); local.writeUInt16LE(4, 28);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(method, 10); entry.writeUInt32LE(data.length, 20); entry.writeUInt32LE(raw.length, 24);
    entry.writeUInt16LE(n.length, 28); entry.writeUInt16LE(3, 32); entry.writeUInt32LE(at, 42);
    parts.push(local, n, Buffer.alloc(4), data); // (4 bytes of extra data, 3 of comment: both must be skipped)
    dir.push(entry, n, Buffer.from('abc'));
    at += 34 + n.length + data.length;
  }
  const end = Buffer.alloc(22), list = Buffer.concat(dir);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(list.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, list, end]);
}

const put = (dir, files) => {
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
};
const read = (dir, name) => fs.readFileSync(path.join(dir, name), 'utf8');

const remove = fs.promises.rm; // (a test below replaces it)

/// An installed CockpitCast in a folder with letters that are not in every code page.
function installed(t, extra = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-update Jiří 日本 '));
  // (Not rmSync: with such letters, Node before 24.24 crashes in it when a file is in use for a moment.)
  t.after(() => remove(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const root = path.join(base, 'CockpitCast');
  put(root, { 'cockpitcast.exe': 'old exe', 'unins000.exe': 'uninstaller', 'unins000.dat': 'its list', 'README.md': 'old', 'host/src/index.mjs': 'old host', 'host/config.json': '{"mine":1}', 'hook/dist/zzz/layout.json': 'built here', 'node/node.exe': 'old node', ...extra });
  return root;
}
const long = 'a long text that is worth packing, '.repeat(20);
const NEW = { 'cockpitcast.exe': 'new exe', 'README.md': long, 'host/src/index.mjs': 'new host', 'host/src/added.mjs': long, 'node/node.exe': 'new node' };

test('the new folder has every file of the zip, and what only this PC has', async (t) => {
  const root = installed(t);
  const dir = await makeNewFolder(root, makeZip(NEW));
  assert.equal(dir, newFolder(root));
  for (const [name, text] of Object.entries(NEW)) assert.equal(read(dir, name), text, name);
  assert.equal(read(dir, 'host/config.json'), '{"mine":1}');
  assert.equal(read(dir, 'hook/dist/zzz/layout.json'), 'built here');
  assert.equal(read(dir, 'unins000.dat'), 'its list');
  assert.ok(fs.existsSync(path.join(dir, MARK)), 'the uninstaller must know');
  assert.equal(read(root, 'host/src/index.mjs'), 'old host', 'the installed version is not touched');
  assert.ok(!fs.existsSync(path.join(root, MARK)));
});

test('a new folder left by an earlier try is not mixed in', async (t) => {
  const root = installed(t);
  put(newFolder(root), { 'host/src/half.mjs': 'from the last try' });
  const dir = await makeNewFolder(root, makeZip(NEW, { slash: '\\' }));
  assert.ok(!fs.existsSync(path.join(dir, 'host/src/half.mjs')));
  assert.equal(read(dir, 'host/src/added.mjs'), long, 'also from a zip with backslashes');
});

test('a zip that is cut off, or has names outside its folder, is refused', async (t) => {
  const root = installed(t);
  await assert.rejects(makeNewFolder(root, makeZip(NEW).subarray(0, 300)), /not a zip/);
  for (const name of ['../evil.txt', 'host/../../evil.txt', '/evil.txt', 'C:/evil.txt']) assert.throws(() => zipFiles(makeZip({ [name]: 'x' })), /unexpected name/, name);
});

test('only a folder that is all ours is swapped', (t) => {
  assert.equal(whyNotSwap(installed(t)), null);
  assert.equal(whyNotSwap(installed(t, { 'License': 'x', 'Unins001.exe': 'x', 'updated.txt': 'x' })), null);
  assert.match(whyNotSwap(installed(t, { 'my notes.txt': 'x' })), /my notes\.txt/);
  assert.match(whyNotSwap(installed(t, { 'games/save.dat': 'x' })), /games/);
  assert.match(whyNotSwap(path.parse(os.tmpdir()).root), /drive/);
});

/// An updater that finds this release (on a small web server) in an installed CockpitCast.
async function updater(t, root, assets, { sums = {} } = {}) {
  const asked = [];
  const server = http.createServer((req, res) => {
    const name = req.url.slice(1);
    asked.push(name);
    if (name === 'release') return res.end(JSON.stringify({ tag_name: 'v9.0.0', html_url: 'x', assets: [...Object.keys(assets), 'SHA256SUMS.txt'].map((n) => ({ name: n, browser_download_url: `http://127.0.0.1:${server.address().port}/${n}` })) }));
    if (name === 'SHA256SUMS.txt') return res.end(Object.entries(assets).map(([n, d]) => `${sums[n] ?? crypto.createHash('sha256').update(d).digest('hex')}  ${n}\n`).join(''));
    res.end(assets[name]);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const dataDir = path.join(path.dirname(root), 'data');
  const u = new Updater({ cfg: { root, dataDir, updates: true, updateRepo: 'me/app', updateUrl: `http://127.0.0.1:${server.address().port}/release` }, version: '1.0.0' });
  t.after(() => u.close());
  u.canInstall = true; // (Windows only otherwise)
  await u.check();
  return { u, asked, dataDir };
}
const SETUP = 'CockpitCast-Host-Setup.exe';
const both = { [ZIP]: makeZip(NEW), [SETUP]: Buffer.from('setup') };

test('with the tray program, an update makes the new folder and does not load Setup', async (t) => {
  const root = installed(t);
  const { u, asked } = await updater(t, root, both);
  assert.deepEqual(await u.download({ swap: true }), { swap: path.join(newFolder(root), 'cockpitcast.exe') });
  assert.equal(read(newFolder(root), 'host/src/index.mjs'), 'new host');
  assert.ok(!asked.includes(SETUP));
});

test('the pages are told how far the update is: forwards only, in few steps', async (t) => {
  const big = { ...NEW, 'node/node.exe': crypto.randomBytes(3_000_000).toString('latin1') };
  const { u } = await updater(t, installed(t), { ...both, [ZIP]: makeZip(big) });
  const told = [];
  u.on('change', ({ state, progress, mb }) => told.push({ state, progress, mb }));
  await u.download({ swap: true });
  u.installing();
  assert.deepEqual([...new Set(told.map((x) => x.state))], ['downloading', 'unpacking', 'installing']);
  const at = told.map((x) => x.progress).filter((x) => x !== undefined);
  assert.ok(at.length > 3 && at.length <= 52, `${at.length} steps`);
  assert.deepEqual(at, [...at].sort((a, b) => a - b));
  assert.ok(at.at(-1) > 0.95 && at.at(-1) <= 1);
  assert.deepEqual(told.filter((x) => x.mb).at(-1).mb, [4, 4]);
  assert.equal(u.info().progress, undefined, 'nothing is left of it');
});

test('Setup does the update when the folder cannot be swapped', async (t) => {
  for (const [why, root, assets, options] of [
    ['no tray program', installed(t), both, {}],
    ['a release without the zip', installed(t), { [SETUP]: both[SETUP] }, { swap: true }],
    ['other things in the folder', installed(t, { 'mine.txt': 'x' }), both, { swap: true }],
    ['a zip that cannot be unpacked', installed(t), { ...both, [ZIP]: Buffer.from('no zip') }, { swap: true }],
  ]) {
    const { u, dataDir } = await updater(t, root, assets);
    assert.deepEqual(await u.download(options), { setup: path.join(dataDir, 'updates', 'CockpitCast-Host-9.0.0-Setup.exe') }, why);
    assert.ok(!fs.existsSync(newFolder(root)), `${why}: nothing is left behind`);
    assert.equal(u.state, 'downloading');
  }
});

test('a swap that did not work: the next try uses Setup', async (t) => {
  const root = installed(t);
  put(newFolder(root), { 'cockpitcast.exe': 'left', [MARK]: '', 'host/package.json': '{"version":"9.0.0"}' });
  const { u } = await updater(t, root, both);
  await u.afterStart();
  assert.ok(!fs.existsSync(newFolder(root)));
  assert.equal(u.state, 'error');
  assert.match(u.error, /version before runs again/);
  await u.check();
  assert.equal(u.state, 'error', 'the next check does not hide it');
  assert.ok((await u.download({ swap: true })).setup);
});

test('after a failure the pages still hear of the next release', async (t) => {
  const { u } = await updater(t, installed(t), both, { sums: { [SETUP]: '0'.repeat(64) } });
  await assert.rejects(u.download(), /checksum/);
  const first = u.info().tried, told = [];
  assert.ok(first > 0);
  u.on('change', (x) => told.push([x.state, x.available]));
  await u.betaChanged();
  assert.deepEqual(told, [['error', false], ['error', true]], 'or "Try again" is gone until something else happens');
  await new Promise((r) => setTimeout(r, 5));
  await assert.rejects(u.download(), /checksum/);
  assert.ok(u.info().tried > first, 'a second failure is another one');
});

test('the rest of an update that was cut short, or that Setup did meanwhile, is removed and not called a failure', async (t) => {
  for (const [why, files] of [
    ['closed while it unpacked', { 'host/package.json': '{"version":"9.0.0"}' }],
    ['Setup installed this version meanwhile', { [MARK]: '', 'host/package.json': '{"version":"1.0.0"}' }],
    ['no version in it', { [MARK]: '' }],
  ]) {
    const root = installed(t);
    put(newFolder(root), files);
    const { u } = await updater(t, root, both);
    await u.afterStart();
    assert.equal(u.state, 'available', why);
    assert.ok(!fs.existsSync(newFolder(root)), why);
    assert.ok((await u.download({ swap: true })).swap, why);
  }
});

test('Setup does the update too when the new folder cannot be made or removed', async (t) => {
  const root = installed(t);
  const { u } = await updater(t, root, both);
  t.after(() => { fs.promises.rm = remove; });
  fs.promises.rm = async () => { throw Object.assign(new Error('EBUSY: in use'), { code: 'EBUSY' }); };
  assert.ok((await u.download({ swap: true })).setup);
});

test('no update while the sim runs, also when it was started during the download', async (t) => {
  const root = installed(t);
  const { u, asked } = await updater(t, root, both);
  const why = 'MSFS runs';
  await assert.rejects(u.download({ swap: true, whyNot: async () => why }), /MSFS runs/);
  assert.ok(!asked.includes(ZIP), 'nothing was loaded');
  for (const swap of [true, false]) {
    let times = 0;
    await assert.rejects(u.download({ swap, whyNot: async () => (++times > 1 ? why : null) }), /MSFS runs/);
    assert.deepEqual([u.state, u.error], ['available', why], 'refused, not failed');
    assert.ok(!fs.existsSync(newFolder(root)), 'or the next start takes it for a failed swap');
  }
  assert.ok((await u.download({ swap: true })).swap, 'and later it works');
});

test('a wrong checksum stops the update, whatever the file', async (t) => {
  const root = installed(t);
  const { u } = await updater(t, root, both, { sums: { [ZIP]: '0'.repeat(64), [SETUP]: '0'.repeat(64) } });
  await assert.rejects(u.download({ swap: true }), /checksum/);
  assert.equal(u.state, 'error');
  assert.ok(!fs.existsSync(newFolder(root)));
});

test('the page is told "updated" only when the rest is done, and a lost host/config.json comes back', async (t) => {
  const root = installed(t);
  put(oldFolder(root), { 'host/package.json': '{"version":"0.9.0"}', 'host/config.json': '{"port":8801}' });
  const { u } = await updater(t, root, both);
  await u.afterStart(async () => {
    assert.equal(u.info().updated, null);
    throw new Error('the hook could not be built');
  }, 0);
  assert.equal(u.info().updated.from, '0.9.0');
  assert.equal(read(root, 'host/config.json'), '{"mine":1}', 'its own one stays');
  await remove(path.join(root, 'host/config.json'));
  put(oldFolder(root), { 'host/config.json': '{"port":8801}' });
  await u.afterStart(null, 0);
  assert.equal(read(root, 'host/config.json'), '{"port":8801}');
});

test('the first start after a swap finishes the update once', async (t) => {
  const root = installed(t);
  put(oldFolder(root), { 'cockpitcast.exe': 'the version before', 'host/package.json': '{"version":"0.9.0"}' });
  const { u } = await updater(t, root, both);
  let times = 0;
  await u.afterStart(() => { times++; }, 0);
  assert.equal(times, 1);
  assert.equal(u.info().updated.from, '0.9.0');
  assert.match(u.info().updated.url, /releases\/tag\/v1\.0\.0$/);
  assert.ok(!fs.existsSync(oldFolder(root)), 'the version before is removed');
  await u.afterStart(() => { times++; }, 0);
  assert.equal(times, 1);
  assert.ok((await u.download({ swap: true })).swap, 'the next update is a swap again');
});
