// An update without Setup. The new version is unpacked into a folder next to the installed one while CockpitCast
// runs; then the new cockpitcast.exe swaps the two folders by name (--swap, tray/src/tray.cpp) and starts. Until the
// swap the installed version is not touched, so an update that stops halfway leaves it as it was.
//
//   CockpitCast             the installed version
//   CockpitCast.update-new  the next one. Still there when CockpitCast starts: the swap did not work, or it is a rest
//   CockpitCast.update-old  the version before. There when CockpitCast starts: it was just updated
//
// Setup stays for the first install, and for an update that cannot be done this way.

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

const inflate = promisify(zlib.inflateRaw);
const run = promisify(execFile);

export const ZIP = 'CockpitCast-Host-windows.zip';
export const newFolder = (root) => `${root}.update-new`;
export const oldFolder = (root) => `${root}.update-old`;
// Tells the uninstaller that these folders hold files it does not know (installer/host.iss).
export const MARK = 'updated.txt';
// What an installed CockpitCast has in its folder, besides Inno Setup's own unins000.*.
const OURS = new Set(['bin', 'config', 'hook', 'host', 'node', 'cockpitcast.exe', 'license', 'readme.md', 'third-party-notices.txt', MARK]);

/// Why this folder cannot be swapped, or null. Only a folder that is all ours: with other things in it (installed
/// into D:\Tools), those would move too.
export function whyNotSwap(root) {
  if (path.dirname(root) === root) return 'it is a whole drive';
  const other = fs.readdirSync(root).find((name) => !OURS.has(name.toLowerCase()) && !/^unins\d{3}\.\w+$/i.test(name));
  return other ? `${other} is in the folder too` : null;
}

/// The files of a zip: [name, method, packed data]. For our own zip (installer/build.ps1): no zip64, no password.
export function zipFiles(buf) {
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('not a zip file');
  const files = [];
  let at = buf.readUInt32LE(end + 16);
  for (let left = buf.readUInt16LE(end + 10); left > 0; left--) {
    const nameEnd = at + 46 + buf.readUInt16LE(at + 28);
    const name = buf.toString('utf8', at + 46, nameEnd).replaceAll('\\', '/');
    const local = buf.readUInt32LE(at + 42);
    const from = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    if (name.startsWith('/') || name.includes(':') || name.split('/').includes('..')) throw new Error(`unexpected name in the zip: ${name}`);
    if (!name.endsWith('/')) files.push([name, buf.readUInt16LE(at + 10), buf.subarray(from, from + buf.readUInt32LE(at + 20))]);
    at = nameEnd + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return files;
}

/// Unpack the zip next to root and complete it. Returns the new folder, ready for the swap. onPart gets how much is
/// done (0 to 1). (Asynchronous throughout: the displays go on meanwhile.)
export async function makeNewFolder(root, zip, onPart = () => {}) {
  const dir = newFolder(root);
  for (const left of [dir, oldFolder(root)]) await fs.promises.rm(left, { recursive: true, force: true });
  const sizes = new Map();
  let done = 0;
  for (const [name, method, packed] of zipFiles(zip)) {
    const data = method ? await inflate(packed) : packed;
    const file = path.join(dir, name);
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    await fs.promises.writeFile(file, data);
    sizes.set(file, data.length);
    onPart((done += packed.length) / zip.length);
  }
  await keepOthers(root, dir);
  await fs.promises.writeFile(path.join(dir, MARK), 'Updated by CockpitCast. Uninstalling removes the folders bin, config, hook, host and node completely.\r\n');
  // Last, when security software has had its time: it can take away a file just written.
  for (const [file, size] of sizes) {
    const now = await fs.promises.stat(file).catch(() => null);
    if (now?.size !== size) throw new Error(`${path.relative(dir, file)} is missing after unpacking (security software may have removed it)`);
  }
  return dir;
}

/// The version in Windows' list of installed apps, which Setup writes there (AppId in installer/host.iss). Only when
/// the entry is for this folder; root is compared by reg.exe, whose output loses letters like "ří".
export async function tellWindows(root, version) {
  const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\{DE835CCC-B853-46D3-AD4A-AEAD8762D9A5}_is1';
  const options = { windowsHide: true };
  await run('reg', ['query', key, '/f', root, '/d', '/e'], options);
  await run('reg', ['add', key, '/v', 'DisplayVersion', '/d', version, '/f'], options);
}

/// Copy every file that the new version does not bring: the uninstaller, the hook built on this PC, host/config.json
/// (and files that only older versions had; Setup leaves those too). (Not fs.cpSync: some Node versions fail on folders with letters like "ří" in their name.)
async function keepOthers(from, to) {
  await fs.promises.mkdir(to, { recursive: true });
  for (const e of await fs.promises.readdir(from, { withFileTypes: true })) {
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.isDirectory()) await keepOthers(a, b);
    else if (e.isFile() && !fs.existsSync(b)) await fs.promises.copyFile(a, b);
  }
}
