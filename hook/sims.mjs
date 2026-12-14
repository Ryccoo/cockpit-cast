// The two sims the hook can go into, MSFS 2024 and MSFS 2020: where each keeps its settings, add-ons and
// own files. Used by build-hook.mjs, install-hook.mjs and setup-hook.mjs (all take --sim 2024|2020; 2024
// when not given). installer/host.iss looks in the same places.
//
// Both come as a Steam and an MS Store version. Each keeps a UserCfg.opt whose InstalledPackagesPath is
// the folder holding Community (and, for MSFS 2020, Official\<OneStore|Steam>\..., the sim's own files).

import fs from 'node:fs';
import path from 'node:path';

const APPDATA = process.env.APPDATA ?? '';
const LOCAL = process.env.LOCALAPPDATA ?? '';

export const SIMS = {
  2024: {
    id: '2024',
    label: 'MSFS 2024',
    exe: 'FlightSimulator2024.exe',
    steamRoot: path.join(APPDATA, 'Microsoft Flight Simulator 2024'),
    storeRoot: path.join(LOCAL, 'Packages', 'Microsoft.Limitless_8wekyb3d8bbwe'),
    // Where the chosen Community folder is remembered (2024 kept this name from before 2020 support).
    savedName: 'hook.json',
    // The built package (dist/<sim>/... for 2020; 2024 kept its place).
    distParts: [],
    // Its Steam folder under steamapps\common, and its MS Store folder under <drive>:\XboxGames.
    steamDir: 'MSFS2024',
    xboxDir: 'Microsoft Flight Simulator 2024',
  },
  2020: {
    id: '2020',
    label: 'MSFS 2020',
    exe: 'FlightSimulator.exe',
    steamRoot: path.join(APPDATA, 'Microsoft Flight Simulator'),
    storeRoot: path.join(LOCAL, 'Packages', 'Microsoft.FlightSimulator_8wekyb3d8bbwe'),
    savedName: 'hook-2020.json',
    distParts: ['2020'],
    steamDir: 'MicrosoftFlightSimulator',
    xboxDir: 'Microsoft Flight Simulator',
  },
};

/// The sim named by --sim (2024 when not given). Exits on an unknown name.
export function simFromArgs(argv) {
  const i = argv.indexOf('--sim');
  const id = i >= 0 ? String(argv[i + 1] ?? '') : '2024';
  if (!SIMS[id]) {
    console.error(`Unknown --sim ${id}: use 2024 or 2020.`);
    process.exit(1);
  }
  return SIMS[id];
}

/// [UserCfg.opt, 'MS Store' | 'Steam'] for a sim, MS Store first.
export function userCfgFiles(sim) {
  return [
    [path.join(sim.storeRoot, 'LocalCache', 'UserCfg.opt'), 'MS Store'],
    [path.join(sim.steamRoot, 'UserCfg.opt'), 'Steam'],
  ];
}

/// [packages folder (InstalledPackagesPath), version] from each UserCfg.opt that exists.
export function packagesFolders(sim) {
  const out = [];
  for (const [f, version] of userCfgFiles(sim)) {
    try {
      const m = /^\s*InstalledPackagesPath\s+"([^"]+)"/m.exec(fs.readFileSync(f, 'utf8'));
      if (m) out.push([m[1], version]);
    } catch {}
  }
  return out;
}

/// Is this sim installed on this PC (it has run at least once: a UserCfg.opt exists)?
export function isInstalled(sim) {
  return userCfgFiles(sim).some(([f]) => fs.existsSync(f));
}
