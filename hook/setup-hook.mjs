// Builds and installs the Community hook in one go: what the installer runs, and the Start menu's
// "Repair Community hook" (needed after every sim update, since the hook holds a copy of a sim file).
//
//   node hook/setup-hook.mjs [--sim 2024|2020] [--pause] [--force] [--community <folder>] [--community-2020 <folder>]
//
// Without --sim it sets up every sim on this PC (hook/sims.mjs): MSFS 2024 (also when no sim is found, so
// setup can ask for its folder), then MSFS 2020 if it is installed. --community is the first sim's folder:
// MSFS 2020's when only MSFS 2020 is installed. The exit code is the first sim's; a later sim that fails makes it 1, never 3.
//
// --pause: run in its own console window (the Start menu entry). It waits for Enter at the end, and if
// the Community folder is not found it asks for it. --force installs even if another Community package
// replaces the same sim file. --community names the Community folder (install-hook.mjs remembers it): the
// first sim's. --community-2020 names MSFS 2020's when both are set up (setup's page has a folder for each).
// The output also goes to %LOCALAPPDATA%\CockpitCast\logs\hook-setup.log.
// Exit code: 0 the hook is installed, 3 no Community folder found, 1 any other failure.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { SIMS, isInstalled, simFromArgs } from './sims.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NOT_FOUND = 3;
const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  console.log('node hook/setup-hook.mjs [--sim 2024|2020] [--pause] [--force] [--community <folder>] [--community-2020 <folder>]');
  process.exit(0);
}
const interactive = args.includes('--pause');
const logFile = path.join(process.env.LOCALAPPDATA ?? HERE, 'CockpitCast', 'logs', 'hook-setup.log');
let text = '';
const say = (s) => {
  text += s + '\n';
  console.log(s);
};

function run(script, extra = []) {
  const r = spawnSync(process.execPath, [path.join(HERE, script), ...extra], { encoding: 'utf8' });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
  if (out) say(out);
  return r.status ?? 1;
}

// Console answers, read as lines (an iterator keeps lines typed ahead; '' at the end of input).
const lines = interactive ? createInterface({ input: process.stdin })[Symbol.asyncIterator]() : null;
async function ask(prompt) {
  process.stdout.write(prompt);
  const { value, done } = await lines.next();
  return done ? '' : value.trim();
}
const keep = args.includes('--force') ? ['--force'] : [];
const ci = args.indexOf('--community');
const community = ci >= 0 && args[ci + 1] ? args[ci + 1] : null;
const c20 = args.indexOf('--community-2020');
const community2020 = c20 >= 0 && args[c20 + 1] ? args[c20 + 1] : null;
const sims = args.includes('--sim')
  ? [simFromArgs(args)]
  : [SIMS[2024], SIMS[2020]].filter((sim) => isInstalled(sim) || (sim.id === '2024' && !isInstalled(SIMS[2020])));

/// Build and install the hook for one sim; returns install-hook's exit code.
async function setUp(sim, folder) {
  say(`CockpitCast: setting up the Community hook for ${sim.label}\n`);
  const simArgs = ['--sim', sim.id];
  let c = run('build-hook.mjs', simArgs);
  if (c === 0) c = run('install-hook.mjs', [...simArgs, ...keep, ...(folder ? ['--community', folder] : [])]);
  // Started from the Start menu: ask where the Community folder is, until it works or the user gives up.
  while (c === NOT_FOUND && lines) {
    const answer = await ask(`\nPaste the full path of ${sim.label}'s Community folder (Enter to skip): `);
    if (!answer) break;
    text += `> ${answer}\n`;
    c = run('install-hook.mjs', [...simArgs, ...keep, '--community', answer]);
  }
  say(c === 0 ? `${sim.label}: done.\n` : `${sim.label}: the hook is NOT installed (see above).\n`);
  return c;
}
let code = 0;
for (const [n, sim] of sims.entries()) {
  const c = await setUp(sim, sim.id === '2020' && community2020 ? community2020 : n === 0 ? community : null);
  if (n === 0) code = c;
  else if (c !== 0 && code === 0) code = 1;
}
say(code === 0 ? 'Done. Restart MSFS if it is running.' : 'Not everything is installed (see above).');
try {
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  fs.writeFileSync(logFile, text);
} catch {}

if (lines) await ask('\nPress Enter to close this window.');
process.exit(code === 0 ? 0 : code === NOT_FOUND ? NOT_FOUND : 1);
