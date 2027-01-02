// What setup (installer/host.iss) shares with the tray program (tray/src/tray.cpp) and with updates without setup
// (host/src/updateFolder.mjs). The first two see each other only by the names of their mutexes: with two different
// ones, CockpitCast would start while setup replaces its files, and setup would stop halfway.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (f) => fs.readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');

test('setup and the tray program use the same names for "setup runs" and "CockpitCast runs"', () => {
  const setup = read('installer/host.iss'), tray = read('tray/src/tray.cpp');
  const replacing = /SetupMutexName = '([^']+)'/.exec(setup)[1], running = /TrayMutexes = '([^']+)'/.exec(setup)[1].split(',');
  const names = (call) => [...tray.matchAll(new RegExp(`${call}\\([^)]*L"([^"]+)"\\)`, 'g'))].map((m) => m[1].replaceAll('\\\\', '\\')).sort();
  // Each is made once and looked for once: the swap of an update stands in for setup.
  assert.deepEqual(names('CreateMutexW'), [replacing, running[0]].sort());
  assert.deepEqual(names('OpenMutexW'), [replacing, running[0]].sort());
  assert.match(setup, /--background";.*Check: IsUpdate; BeforeInstall: LetStart/, 'after an update CockpitCast starts only when setup let go of its name first');
});

test('an update without setup and the uninstaller mean the same app and the same folders', () => {
  const setup = read('installer/host.iss'), update = read('host/src/updateFolder.mjs');
  const id = /^AppId=\{(\{[0-9A-F-]+\})/m.exec(setup)[1];
  assert.ok(update.includes(`\\\\${id}_is1`), id);
  const known = new Function(`const MARK = ''; return ${/new Set\((\[[^\]]+\])\)/.exec(update)[1]}`)();
  const ours = known.filter((n) => n && !n.includes('.') && n !== 'license');
  const removed = [...setup.matchAll(/DelTree\(App \+ '\\(\w+)'/g)].map((m) => m[1]);
  assert.deepEqual(removed.sort(), ours.sort());
  // What the build puts into the folder is all known there, or no copy could ever be swapped.
  const build = read('installer/build.ps1');
  const built = [...build.matchAll(/"\$h\\([\w.-]+)/g)].map((m) => m[1]); // its folders, and cockpitcast.exe
  for (const [, from] of build.matchAll(/Copy-Item (.+) \$h\b/g)) { // files copied under their own name
    built.push(from.startsWith('$') ? new RegExp(`\\${from} = [^']*'([^']+)'`).exec(build)[1] : from.replace(/^.*\\|"/g, ''));
  }
  assert.ok(['cockpitcast.exe', 'README.md', 'THIRD-PARTY-NOTICES.txt', 'bin'].every((n) => built.includes(n)), built.join());
  for (const name of built) assert.ok(known.includes(name.toLowerCase()), name);
});
