// Updates: checks GitHub for a newer release (a minute after start, then twice a day) and, on request,
// installs it. Nothing is installed without someone asking (tray menu, or the banner in the editor or
// monitor on this PC).
//
// Installing (installed copies on Windows only; a git checkout just shows that a release exists):
//   1. download CockpitCast-Host-windows.zip from the release, check it against the release's
//      SHA256SUMS.txt, and unpack it next to the installed folder (updateFolder.mjs);
//   2. the caller tells the client apps to update too;
//   3. the tray launcher stops the host, starts the new cockpitcast.exe and exits (tray/src/tray.cpp, "swap"):
//      that swaps the two folders and starts CockpitCast; afterStart() does the rest.
// Or with CockpitCast-Host-Setup.exe, when the folders cannot be swapped: the tray launcher starts it ("install");
//   without the launcher, the host starts it itself and exits.
//   It runs silently (a progress window only), waits for CockpitCast to close, and starts it again when done
//   (/UPDATE=1, see installer/host.iss).
// Both write %LOCALAPPDATA%\CockpitCast\logs\update-install.log.
// Turn the check off with "updates": false in host/config.json or COCKPITCAST_UPDATES=0.
//
// Betas: a version tag with a suffix (v0.2.5-beta.1) is published as a GitHub pre-release, which
// "latest" never returns. Only copies with beta versions switched on (the monitor page on the sim PC;
// saved in <dataDir>/update-settings.json, or COCKPITCAST_UPDATE_CHANNEL=beta) look at all releases
// and take the newest, beta or not. A beta counts as older than its release (0.2.5-beta.1 < 0.2.5),
// so a beta copy updates to the release like everyone else.

import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { SavedFile } from './files.mjs';
import { makeLog } from './log.mjs';
import { MARK, ZIP, makeNewFolder, newFolder, oldFolder, whyNotSwap } from './updateFolder.mjs';

const log = makeLog('update');
const FIRST_CHECK_MS = 60_000;
const CHECK_EVERY_MS = 12 * 3600_000;
const ASSET = 'CockpitCast-Host-Setup.exe';
const VERSION_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/;
const SUMS = 'SHA256SUMS.txt';
// Never fails: a folder that is still in use goes at the next start.
const remove = (dir) => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 1000 })
  .catch((e) => log.warn(`could not remove ${dir}: ${e.message}`));

export class Updater extends EventEmitter {
  constructor({ cfg, version }) {
    super();
    this.cfg = cfg;
    this.current = version;
    this.repo = cfg.updateRepo;
    this.dir = path.join(cfg.dataDir, 'updates');
    // Installed by the Setup program (its uninstaller sits next to the tray launcher).
    this.installDir = cfg.root;
    this.canInstall = process.platform === 'win32' && fs.existsSync(path.join(cfg.root, 'unins000.exe')) && fs.existsSync(path.join(cfg.root, 'cockpitcast.exe'));
    this.release = null; // { version, url, assets: { name: download url } }
    this.state = 'idle'; // idle | available | downloading | unpacking | installing | error
    this.error = null;
    this.progress = null; // while updating: how far it is (0 to 1), and the megabytes [loaded, all]
    this.updated = null; // after an update without Setup: { from: the version before, url: what is new }
    this.tried = 0; // when the last update was tried
    this.timers = [];
    this.beta = cfg.updateChannel === 'beta';
    this.saved = new SavedFile(path.join(cfg.dataDir, 'update-settings.json'), {
      log,
      take: (saved) => { if (typeof saved.beta === 'boolean' && !process.env.COCKPITCAST_UPDATE_CHANNEL) this.beta = saved.beta; },
      give: () => JSON.stringify({ beta: this.beta }, null, 2) + '\n',
      again: () => { if (this.timers.length) this.betaChanged(); },
    });
  }

  /// Switch beta versions on or off (saved), and check again straight away.
  setBeta(on) {
    this.saved.change(() => { this.beta = !!on; });
    return this.betaChanged();
  }

  betaChanged() {
    log.info(`beta versions ${this.beta ? 'on' : 'off'}`);
    this.release = null;
    if (this.state === 'available') this.set('idle');
    else this.emit('change', this.info());
    return this.check();
  }

  start() {
    if (!this.cfg.updates || !(this.repo || this.cfg.updateUrl)) return void log.info('update check off');
    this.timers.push(setTimeout(() => this.check(), FIRST_CHECK_MS));
    this.timers.push(setInterval(() => this.check(), CHECK_EVERY_MS));
    this.cleanOld();
  }

  /// For the status message (pages show a banner; client apps ignore it).
  info() {
    return {
      current: this.current,
      latest: this.release?.version ?? null,
      available: !!this.release && newer(this.release.version, this.current),
      url: this.release?.url ?? null,
      state: this.state,
      error: this.error,
      canInstall: this.canInstall,
      beta: this.beta,
      ...this.progress,
      updated: this.updated,
      tried: this.tried,
    };
  }

  async check() {
    try {
      // updateUrl (tests) answers like releases/latest: one release, or a list of them.
      const url = this.cfg.updateUrl || `https://api.github.com/repos/${this.repo}/releases${this.beta ? '?per_page=20' : '/latest'}`;
      const res = await fetch(url, {
        headers: { accept: 'application/vnd.github+json', 'user-agent': 'cockpitcast-updater' },
        signal: AbortSignal.timeout(20_000),
      });
      if (res.status === 404) return; // no release yet
      if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
      const body = await res.json();
      const r = Array.isArray(body) ? pickRelease(body, this.beta) : body;
      if (!r) return; // no usable release
      const version = String(r.tag_name ?? '').replace(/^v/, '');
      if (!VERSION_RE.test(version)) throw new Error(`unexpected release tag '${r.tag_name}'`);
      const assets = Object.fromEntries((r.assets ?? []).map((a) => [a.name, a.browser_download_url]));
      const was = this.release?.version;
      this.release = { version, url: r.html_url, assets };
      if (newer(version, this.current)) {
        if (was !== version) log.info(`CockpitCast ${version} is available (this is ${this.current}): ${r.html_url}`);
        if (this.state === 'idle') this.set('available');
        else this.emit('change', this.info()); // (an error stays until someone tries again)
      } else if (this.state === 'available' || this.state === 'error') this.set('idle');
    } catch (e) {
      log.warn(`update check failed: ${e.message}`);
    }
  }

  /// Download the new version and check it. Returns { swap: the new cockpitcast.exe }, whose folder is ready to take
  /// the place of the installed one, or { setup: the installer }. canSwap: the tray launcher is there to start it.
  /// whyNot: tells why no update can be installed now, or null. Asked again at the end: loading takes its time.
  async download({ swap: canSwap = false, whyNot = async () => null } = {}) {
    if (!this.canInstall) throw new Error('this copy was not installed with the Setup program; download the new version from the website');
    if (!this.release || !newer(this.release.version, this.current)) throw new Error('no newer version');
    const { version, assets } = this.release;
    if (!assets[ASSET] || !assets[SUMS]) throw new Error(`the release has no ${ASSET} or ${SUMS}`);
    const root = this.installDir;
    const askFirst = async () => {
      const why = await whyNot();
      if (why) throw Object.assign(new Error(why), { refused: true });
    };
    this.tried = Date.now();
    this.set('downloading');
    try {
      await askFirst();
      const sums = await (await get(assets[SUMS])).text();
      const load = async (name) => {
        const want = sums.split(/\r?\n/).map((l) => l.trim().split(/\s+\*?/)).find((p) => p[1] === name)?.[0]?.toLowerCase();
        if (!/^[0-9a-f]{64}$/.test(want ?? '')) throw new Error(`${SUMS} has no checksum for ${name}`);
        const data = await read(await get(assets[name]), (have, all) => this.advance(0.8 * have / all, [have, all].map((n) => Math.round(n / 1e6))));
        const have = crypto.createHash('sha256').update(data).digest('hex');
        if (have !== want) throw new Error('the download does not match its checksum');
        return data;
      };
      let next = null;
      if (canSwap && assets[ZIP]) {
        try {
          const why = this.swapFailed ? 'the last swap did not work' : whyNotSwap(root);
          if (why) throw new Error(why);
          const zip = await load(ZIP);
          this.set('unpacking');
          const dir = await makeNewFolder(root, zip, (part) => this.advance(0.8 + 0.2 * part));
          log.info(`${version} is ready in ${dir}`);
          next = { swap: path.join(dir, 'cockpitcast.exe') };
        } catch (e) {
          log.warn(`updating with Setup instead of a new folder: ${e.message}`);
          this.set('downloading');
          await remove(newFolder(root));
        }
      }
      if (next) {
        await askFirst();
        return next;
      }
      const data = await load(ASSET);
      await askFirst();
      fs.mkdirSync(this.dir, { recursive: true });
      const file = path.join(this.dir, `CockpitCast-Host-${version}-Setup.exe`);
      fs.writeFileSync(file, data);
      log.info(`downloaded ${file} (${(data.length / 1e6).toFixed(1)} MB, checksum OK)`);
      return { setup: file };
    } catch (e) {
      await remove(newFolder(root)); // or the next start takes it for a swap that did not work
      this.set(e.refused ? 'available' : 'error', e.message);
      throw e;
    }
  }

  /// When CockpitCast starts: after a swap, do what else belongs to an update (finish) and remove the version before.
  async afterStart(finish, wait = 10_000) {
    const root = this.installDir;
    if (!this.canInstall) return;
    const versionIn = (dir) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(dir, 'host', 'package.json'), 'utf8')).version;
      } catch {
        return '';
      }
    };
    if (fs.existsSync(newFolder(root))) {
      // Complete, and newer than what runs: the swap did not work. Else it is only a rest: CockpitCast was closed while
      // it unpacked, or Setup installed that version meanwhile.
      if (fs.existsSync(path.join(newFolder(root), MARK)) && newer(versionIn(newFolder(root)), this.current)) {
        this.swapFailed = true;
        log.warn('the last update could not replace the folder; the next one uses Setup');
        await this.check(); // so that "Try again" knows what to load
        this.tried = Date.now();
        this.set('error', 'The new version could not take its place (a file was in use, or security software stopped it), so the version before runs again. Try again: CockpitCast then uses its installer.');
      }
      await remove(newFolder(root));
    }
    if (!fs.existsSync(oldFolder(root))) return;
    const from = versionIn(oldFolder(root));
    log.info(`updated to ${this.current}${from ? ` from ${from}` : ''}`);
    // Missing only when the swap broke off halfway (the power went) and Setup installed CockpitCast again. (Used from
    // the next start on: this one has read its settings.)
    const config = path.join('host', 'config.json');
    if (!fs.existsSync(path.join(root, config))) {
      await fs.promises.copyFile(path.join(oldFolder(root), config), path.join(root, config))
        .then(() => log.warn('host/config.json is back from the version before: start CockpitCast again to use it'), () => {});
    }
    try {
      await finish?.();
    } catch (e) {
      log.warn(`after the update: ${e.message}`);
    }
    this.updated = { from, url: `https://github.com/${this.repo}/releases/tag/v${this.current}` }; // now it is all done
    this.emit('change', this.info());
    await new Promise((r) => this.timers.push(setTimeout(r, wait))); // its last programs are closing
    await remove(oldFolder(root));
  }

  /// The arguments for a silent update (the tray launcher uses the same ones).
  installerArgs() {
    return ['/SILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/CLOSEAPPLICATIONS', '/UPDATE=1', `/LOG=${path.join(this.cfg.dataDir, 'logs', 'update-install.log')}`];
  }

  /// Start the installer here (no tray launcher). The caller then stops the host.
  runInstaller(file) {
    spawn(file, this.installerArgs(), { detached: true, stdio: 'ignore' }).unref();
    log.info(`started ${path.basename(file)}`);
  }

  installing() {
    this.set('installing');
  }

  set(state, error = null) {
    this.state = state;
    this.error = error;
    if (state !== 'unpacking') this.progress = null;
    this.emit('change', this.info());
  }

  /// How far the update is, for the plane on its card. Told in steps of 2 %: every page and device gets each one.
  advance(progress, mb = null) {
    if (progress - (this.progress?.progress ?? 0) < 0.02) return;
    this.progress = { progress: Math.round(progress * 100) / 100, mb };
    this.emit('change', this.info());
  }

  /// Installers of versions already installed.
  cleanOld() {
    try {
      for (const name of fs.readdirSync(this.dir)) {
        const v = /^CockpitCast-Host-(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)-Setup\.exe$/.exec(name)?.[1];
        if (v && !newer(v, this.current)) fs.rmSync(path.join(this.dir, name), { force: true });
      }
    } catch {}
  }

  close() {
    for (const t of this.timers) clearTimeout(t);
  }
}

/// The body of an answer; onPart gets the bytes so far and all of them (when the server tells).
async function read(res, onPart) {
  const all = Number(res.headers.get('content-length')), parts = [];
  let have = 0;
  for await (const part of res.body) {
    parts.push(part);
    have += part.length;
    if (all) onPart(have, all);
  }
  return Buffer.concat(parts);
}

async function get(url) {
  const res = await fetch(url, { headers: { 'user-agent': 'cockpitcast-updater' }, redirect: 'follow', signal: AbortSignal.timeout(300_000) });
  if (!res.ok) throw new Error(`download failed (${res.status}): ${url}`);
  return res;
}

/// The newest release in a GitHub release list: published (not drafts), with a version tag; betas
/// (pre-releases) only if beta is on.
export function pickRelease(list, beta) {
  let best = null;
  for (const r of list) {
    const v = String(r?.tag_name ?? '').replace(/^v/, '');
    if (r?.draft || !VERSION_RE.test(v) || ((r.prerelease || v.includes('-')) && !beta)) continue;
    if (!best || newer(v, String(best.tag_name).replace(/^v/, ''))) best = r;
  }
  return best;
}

/// a > b, for "x.y.z" versions with an optional pre-release suffix ("0.2.5-beta.2"). As in semver: a
/// pre-release is older than its release (0.2.5-beta.1 < 0.2.5), and suffixes compare part by part
/// (numbers as numbers: beta.2 < beta.10).
export function newer(a, b) {
  const split = (v) => {
    const i = String(v).indexOf('-');
    return i < 0 ? [String(v), ''] : [String(v).slice(0, i), String(v).slice(i + 1)];
  };
  const [ma, pa] = split(a), [mb, pb] = split(b);
  const na = ma.split('.').map(Number), nb = mb.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((na[i] || 0) !== (nb[i] || 0)) return (na[i] || 0) > (nb[i] || 0);
  if (pa === pb) return false;
  if (!pa || !pb) return !pa; // the release is newer than any of its pre-releases
  const xa = pa.split('.'), xb = pb.split('.');
  for (let i = 0; i < Math.max(xa.length, xb.length); i++) {
    if (xa[i] === undefined || xb[i] === undefined) return xb[i] === undefined; // longer = newer
    if (xa[i] === xb[i]) continue;
    const da = /^\d+$/.test(xa[i]), db = /^\d+$/.test(xb[i]);
    if (da && db) return Number(xa[i]) > Number(xb[i]);
    if (da !== db) return !da; // text parts sort after numbers
    return xa[i] > xb[i];
  }
  return false;
}
