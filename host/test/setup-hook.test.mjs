// Which sims hook/setup-hook.mjs sets up, and the Community folder each gets (setup's boxes and fields,
// and the Start menu's Repair). It runs next to stand-ins for build-hook.mjs and install-hook.mjs that
// only write down their arguments, with LOCALAPPDATA and APPDATA in a scratch folder: nothing on this PC
// is read or changed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HOOK = fileURLToPath(new URL('../../hook/', import.meta.url));

/// Runs setup-hook with these sims installed; fails = { sim id: install-hook's exit code }.
function setup(t, installed, args, fails = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-setup-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const hook = path.join(root, 'hook');
  fs.mkdirSync(hook);
  for (const f of ['setup-hook.mjs', 'sims.mjs']) fs.copyFileSync(path.join(HOOK, f), path.join(hook, f));
  const calls = path.join(root, 'calls.txt');
  const record = `import fs from 'node:fs';
const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify([NAME, ...a]) + '\\n');
process.exitCode = NAME === 'install' ? (${JSON.stringify(fails)}[a[a.indexOf('--sim') + 1]] ?? 0) : 0;
`;
  for (const n of ['build', 'install']) fs.writeFileSync(path.join(hook, `${n}-hook.mjs`), record.replaceAll('NAME', `'${n}'`));
  const env = { ...process.env, LOCALAPPDATA: path.join(root, 'local'), APPDATA: path.join(root, 'roaming') };
  for (const id of installed) {
    const dir = path.join(env.APPDATA, id === '2020' ? 'Microsoft Flight Simulator' : 'Microsoft Flight Simulator 2024');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'UserCfg.opt'), '');
  }
  const r = spawnSync(process.execPath, [path.join(hook, 'setup-hook.mjs'), ...args], { env, encoding: 'utf8', input: '\n' });
  const all = fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
  return { code: r.status, installs: all.filter((c) => c[0] === 'install').map((c) => c.slice(1)) };
}

test('both sims: each gets its own folder', (t) => {
  const r = setup(t, ['2024', '2020'], ['--community', 'A', '--community-2020', 'B']);
  assert.equal(r.code, 0);
  assert.deepEqual(r.installs, [['--sim', '2024', '--community', 'A'], ['--sim', '2020', '--community', 'B']]);
});

test('both sims, one folder: it is MSFS 2024\'s, never MSFS 2020\'s', (t) => {
  assert.deepEqual(setup(t, ['2024', '2020'], ['--community', 'A']).installs, [['--sim', '2024', '--community', 'A'], ['--sim', '2020']]);
});

test('--sim with both installed: only that sim', (t) => {
  assert.deepEqual(setup(t, ['2024', '2020'], ['--sim', '2024', '--community', 'A']).installs, [['--sim', '2024', '--community', 'A']]);
  assert.deepEqual(setup(t, ['2024', '2020'], ['--sim', '2020', '--community', 'B']).installs, [['--sim', '2020', '--community', 'B']]);
});

test('Repair (--pause): every sim, or only the one its shortcut names', (t) => {
  assert.deepEqual(setup(t, ['2024', '2020'], ['--pause']).installs, [['--sim', '2024'], ['--sim', '2020']]);
  assert.deepEqual(setup(t, ['2024', '2020'], ['--pause', '--sim', '2024']).installs, [['--sim', '2024']]);
});

test('no --sim: the installed sim, or MSFS 2024 when none is found', (t) => {
  assert.deepEqual(setup(t, ['2020'], ['--community', 'B']).installs, [['--sim', '2020', '--community', 'B']]);
  assert.deepEqual(setup(t, [], []).installs, [['--sim', '2024']]);
});

test('exit code: 3 only when the first sim has no folder; a later sim that fails makes it 1', (t) => {
  assert.equal(setup(t, ['2024', '2020'], [], { 2024: 3 }).code, 3);
  assert.equal(setup(t, ['2024', '2020'], [], { 2020: 3 }).code, 1);
  // Setup's second try, with the folder it asked for: MSFS 2020 is still missing, and that shows.
  assert.equal(setup(t, ['2024', '2020'], ['--community', 'A'], { 2020: 3 }).code, 1);
});
