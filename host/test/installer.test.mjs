// Setup (installer/host.iss) and the tray program (tray/src/tray.cpp) see each other only by these names: with two
// different ones, CockpitCast would start while setup replaces its files, and setup would stop halfway.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (f) => fs.readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');

test('setup and the tray program use the same names for "setup runs" and "CockpitCast runs"', () => {
  const setup = read('installer/host.iss'), tray = read('tray/src/tray.cpp');
  const replacing = /SetupMutexName = '([^']+)'/.exec(setup)[1], running = /TrayMutexes = '([^']+)'/.exec(setup)[1].split(',');
  assert.equal(/OpenMutexW\(SYNCHRONIZE, FALSE, L"([^"]+)"\)/.exec(tray)[1].replaceAll('\\\\', '\\'), replacing);
  assert.ok(running.includes(/CreateMutexW\(nullptr, TRUE, L"([^"]+)"\)/.exec(tray)[1].replaceAll('\\\\', '\\')));
  assert.match(setup, /--background";.*Check: IsUpdate; BeforeInstall: LetStart/, 'after an update CockpitCast starts only when setup let go of its name first');
});
