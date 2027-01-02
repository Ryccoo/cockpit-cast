// Decides what each client screen shows, so client boxes need no keyboard: they start as
// "screen 1" / "screen 2" and follow the host.
//
//   glass: the loaded cockpit holds a primary display (PFD, MFD, EICAS...; see displayRegistry.mjs),
//          or the hook has reported such an instrument (a few seconds after loading). Once glass, the
//          aircraft stays glass until the next aircraft.
//          Each screen shows its assigned glass display if the cockpit has it; screens whose display is
//          missing take the cockpit's other primary displays in order (PFD first, then MFD, then the
//          rest), so aircraft with other avionics work without setup. A screen left without one shows
//          its steam layout.
//          A screen can have a layout for glass cockpits instead (glassLayout). It shows that when the
//          cockpit has one of the displays on it (or none is on it): a G1000 layout does not leave the
//          screen black in an Airbus, which then gets its own displays as above.
//   steam: the hook has reported the cockpit's instruments, none of them glass, and the list has not
//          grown for SETTLE_MS (radios and such only); or, when the hook reports nothing at all, the
//          flight has been live for steamAfterSec. Each screen shows its steam-gauge layout
//          (e.g. 1 = six-pack, 2 = engine-radios).
//   In both modes, a screen whose assigned glass display is in the cockpit shows it (e.g. a GPS unit
//   on screen 3 of a steam-gauge aircraft).
//   In menus and loading the last mode is kept; after an aircraft change, and before any decision,
//   screens show "waiting".
//   cfg.screenMode 'glass' or 'steam' forces a mode (testing, or aircraft the detection gets wrong).
//
// Per-aircraft choices: for any aircraft (by its folder name, e.g. asobo_tbm930), a screen can be set
// to always show one layout or one glass display. That screen then skips the glass/steam detection
// while that aircraft is loaded; the other screens keep the defaults. Glass displays chosen this way
// are not handed out again to the screens that fill themselves in automatically.
//
// Pages: a button on a layout can show another layout on the screen it is pressed on, and the tray menu on any screen
// (turnPage()), until one of them goes back, or until another aircraft, another choice for the screen, or the sim closed. Not saved.
//
// Emits 'change' with the list whenever any screen's content changes.

import { EventEmitter } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { lanAddresses } from './discovery.mjs';
import { SavedFile, readSaved, replaceFile } from './files.mjs';
import { makeLog } from './log.mjs';
import { guessPrimary } from './displayRegistry.mjs';

const log = makeLog('screens');
const SETTLE_MS = 10_000;

/// Where a web browser on the network opens this host: http://<the PC's network address>:<port>. Its
/// screens are at /view?screen=<id> (public/screen.html in a browser). Of the addresses mDNS announces
/// (discovery.mjs), the home network's: virtual adapters (WSL, Hyper-V, virtual machines) last, and
/// 192.168.x.x (what home routers give) first. This PC's name when it has no network address.
export function webBase(port, addrs = lanAddresses()) {
  const score = ({ name, address }) =>
    (VIRTUAL.test(name) ? 0 : 4) + (address.startsWith('192.168.') ? 2 : 0) + (/^10\./.test(address) ? 1 : 0);
  const best = [...addrs].sort((x, y) => score(y) - score(x))[0];
  return `http://${best?.address ?? os.hostname()}:${port}`;
}
const VIRTUAL = /vEthernet|WSL|Hyper-V|VirtualBox|VMware|Docker|Loopback/i;

export class Screens extends EventEmitter {
  /// layoutDisplays: (layout id) => ids of the displays on it, or null when there is no such layout.
  constructor({ cfg, sim, hook, registry, instruments = null, layoutDisplays = () => null }) {
    super();
    this.layoutDisplays = layoutDisplays;
    this.cfg = cfg;
    // Assignments (which glass display / steam layout per screen): host config, overridden by what the
    // user saved in the editor (dataDir/screens.json).
    this.file = path.join(cfg.dataDir, 'screens.json');
    this.assignments = cfg.screens.map((s) => ({ ...s }));
    // aircraft -> { screen id -> { kind: 'layout' | 'display', id } }
    this.perAircraft = {};
    this.held = false; // the file could be neither read nor set aside: nothing may be written over it
    this.load();
    // Readable aircraft names for the editor (folder name -> the sim's TITLE), remembered so aircraft
    // that are not loaded show them too. (Older versions had aircraft-names.json, in which an aircraft could have the
    // name of the one loaded after it. It is not read: a folder name until the next flight is better than a wrong name.)
    this.names = {};
    this.savedNames = new SavedFile(path.join(cfg.dataDir, 'aircraft-titles.json'), {
      log, take: (names) => { this.names = { ...names }; }, give: () => JSON.stringify(this.names, null, 2), again: () => { this.last = ''; this.update(); },
    });
    this.sim = sim;
    this.hook = hook;
    this.registry = registry;
    this.instruments = instruments;
    this.aircraft = null;
    this.pages = new Map(); // screen id -> { id: the layout a person turned to, from: placeOf() then }
    registry.on('change', () => this.update());
    instruments?.on('change', () => this.update());
    this.mode = cfg.screenMode === 'glass' || cfg.screenMode === 'steam' ? cfg.screenMode : 'waiting';
    this.last = '';
    this.timer = setInterval(() => { if (this.held) this.load(1); this.update(); }, 1000);
    sim.on('status', () => this.update());
    hook.on('status', () => this.update());
    this.update();
  }

  /// What people saved, when there is something.
  load(tries = 10) {
    this.held = readSaved(this.file, (saved) => {
      if (Array.isArray(saved.screens) && saved.screens.length) this.assignments = saved.screens.map(cleanScreen);
      this.perAircraft = cleanPerAircraft(saved.aircraft, this.assignments);
    }, { log, what: 'the default screens', tries, again: this.held });
  }

  decideMode() {
    if (this.cfg.screenMode === 'glass' || this.cfg.screenMode === 'steam') return this.cfg.screenMode;
    const s = this.sim.status();
    // The sim is closed: every screen waits for it (no last picture left standing), and the next flight
    // decides again.
    if (!s.connected) {
      this.aircraft = null;
      return 'waiting';
    }
    // Another aircraft: decide again (its instruments arrive within seconds).
    if (s.aircraft && s.aircraft !== this.aircraft) {
      const first = this.aircraft === null;
      this.aircraft = s.aircraft;
      if (!first) this.mode = 'waiting';
    }
    if ([...this.hook.present()].some((id) => this.registry.get(id)?.primary)) return 'glass';
    const cockpit = this.instruments?.cockpit();
    const reported = cockpit && cockpit.aircraft === s.aircraft ? cockpit.instruments : [];
    const isGlass = (i) => {
      const d = this.registry.byKey(i.key);
      return d ? d.primary : guessPrimary(i.key, i.url);
    };
    if (reported.some(isGlass)) return 'glass';
    // Once glass, an aircraft stays glass until the next aircraft (pages may close and reopen).
    if (this.mode === 'glass') return 'glass';
    if (!s.inFlight) return this.mode; // menus, loading: keep what we have
    if (reported.length && Date.now() - cockpit.changedAt >= SETTLE_MS && s.liveForSec >= SETTLE_MS / 1000) return 'steam';
    if (!reported.length && s.liveForSec >= this.cfg.steamAfterSec) return 'steam'; // the hook reports nothing
    return this.mode;
  }

  update() {
    const mode = this.decideMode();
    if (mode !== this.mode) {
      log.info(`mode: ${this.mode} -> ${mode}${this.sim.status().aircraft ? ` (${this.sim.status().aircraft})` : ''}`);
      this.mode = mode;
    }
    const { aircraft, title } = this.sim.status();
    if (aircraft && title && this.names[aircraft] !== title) this.savedNames.change(() => { this.names[aircraft] = title; });
    const normal = this.normal();
    for (const id of this.pages.keys()) if (!this.pageOf(normal.find((s) => s.id === id))) this.pages.delete(id);
    const list = this.list();
    const json = JSON.stringify([list, aircraft ?? null, title ?? null, this.held]);
    if (json === this.last) return;
    this.last = json;
    this.emit('change', list);
  }

  /// What each screen shows now. page: a person turned to this layout with a button on the screen.
  list() {
    return this.normal().map((s) => { const page = this.pageOf(s); return page ? { ...s, show: { kind: 'layout', id: page.id }, page: true } : s; });
  }

  /// The sim is closed: nothing to show anywhere, whatever was assigned. (Its last aircraft may still be known.)
  closed() { return this.mode === 'waiting' && !this.sim.status().connected; }

  /// The page a person turned this screen to, as long as it counts.
  pageOf(s) {
    if (this.closed()) return null;
    const page = s && this.pages.get(s.id);
    return page && page.from === this.placeOf(s) && this.layoutDisplays(page.id) ? page : null;
  }

  /// The aircraft and what people chose for this screen in it. (Not what it shows: a display that goes dark for a moment
  /// does not turn the page back.)
  placeOf(s) {
    const { aircraft } = this.sim.status();
    return JSON.stringify([aircraft ?? null, this.perAircraft[aircraft]?.[s.id] ?? null, s.glass, s.glassLayout, s.steam]);
  }

  /// Shows this layout on this screen; '': what it shows normally. Returns null, or why not (a message for people).
  turnPage(screen, layout) {
    const s = this.normal().find((x) => x.id === screen);
    if (!s) return 'This button turns the page of a screen, and this is not one of the screens of CockpitCast.';
    if (layout && !this.layoutDisplays(layout)) return 'The layout this button goes to is not there any more. Choose another one for it in the layout editor.';
    if (!layout || (s.show.kind === 'layout' && s.show.id === layout)) this.pages.delete(s.id);
    else this.pages.set(s.id, { id: layout, from: this.placeOf(s) });
    this.update();
    return null;
  }

  /// For the tray menu: what each screen shows normally (the name of it, or null), and the layouts turnPage() can show there
  /// instead. page: the one it shows now, or null. fits: one for the loaded cockpit, or shown now. No layouts while the sim
  /// is closed: nothing to show then.
  choices(layouts, displayName) {
    const closed = this.closed(), present = this.hook.present(), shown = this.list();
    const all = closed ? [] : layouts.map(({ id, name }) => ({ id, name, fits: this.fits(id, present) }));
    const nameOf = ({ kind, id }) => (kind === 'layout' ? layouts.find((l) => l.id === id)?.name ?? id : kind === 'display' ? displayName(id) : null);
    return this.normal().map((s, i) => {
      const own = s.show.kind === 'layout' ? s.show.id : null, page = shown[i].page && shown[i].show.id !== own ? shown[i].show.id : null;
      return { id: s.id, name: s.name, normal: nameOf(s.show), page, layouts: all.filter((l) => l.id !== own).map((l) => ({ ...l, fits: l.fits || l.id === page })) };
    });
  }

  /// What each screen shows when nobody turned a page.
  normal() {
    const closed = this.closed();
    const present = closed ? new Set() : this.hook.present();
    const aircraft = closed ? null : this.sim.status().aircraft ?? null;
    const own = { ...((aircraft && this.perAircraft[aircraft]) || {}) }, custom = new Set(Object.keys(own));
    // The layout for glass cockpits is chosen by hand too, for all aircraft.
    for (const s of this.assignments) if (this.mode === 'glass' && !own[s.id] && s.glassLayout && this.fits(s.glassLayout, present)) own[s.id] = { kind: 'layout', id: s.glassLayout };
    // Assigned displays the cockpit has (screens with a layout or a choice of their own take no part).
    const pick = this.assignments.map((s) => (!own[s.id] && s.glass && present.has(s.glass) ? s.glass : null));
    // Glass mode: screens without one take the cockpit's remaining primary displays.
    if (this.mode === 'glass') {
      const used = new Set([...pick.filter(Boolean), ...Object.values(own).filter((o) => o.kind === 'display').map((o) => o.id)]);
      // (Those on a layout for glass cockpits come last: a PFD on one screen leaves the MFD for the next one.)
      const onLayouts = new Set(this.assignments.flatMap((s) => (!custom.has(s.id) && own[s.id] ? this.layoutDisplays(s.glassLayout) : [])));
      const pool = [...present].filter((id) => !used.has(id) && this.registry.get(id)?.primary).sort((a, b) => onLayouts.has(a) - onLayouts.has(b) || rank(this.registry.get(a)) - rank(this.registry.get(b)) || a.localeCompare(b));
      for (let i = 0; i < pick.length; i++) if (!pick[i] && !own[this.assignments[i].id]) pick[i] = pool.shift() ?? null;
    }
    return this.assignments.map((s, i) => {
      let show = { kind: 'waiting' };
      if (own[s.id]) show = { ...own[s.id] };
      else if (pick[i]) show = { kind: 'display', id: pick[i] };
      else if (this.mode !== 'waiting' && s.steam) show = { kind: 'layout', id: s.steam };
      return { id: s.id, name: s.name, mode: this.mode, show, custom: custom.has(s.id), glass: s.glass ?? null, glassLayout: s.glassLayout ?? null, steam: s.steam ?? null, local: s.local ?? null };
    });
  }

  /// Is this layout one for the loaded cockpit? (As with a single display: only while the cockpit has it.)
  fits(id, present) {
    const displays = this.layoutDisplays(id);
    return !!displays && (!displays.length || displays.some((d) => present.has(d)));
  }

  /// Extra fields for the 'screens' message (the editor uses them; clients only read 'screens'):
  /// the loaded aircraft, the per-aircraft choices, every aircraft the host knows of, and readable names
  /// (aircraftNames: folder name -> the sim's title) for those it has seen loaded. held: these are the default screens,
  /// because the file with people's own cannot be read now.
  extra() {
    const aircraft = this.sim.status().aircraft ?? null;
    const known = new Set(Object.keys(this.perAircraft));
    for (const name of Object.keys(this.instruments?.byAircraft ?? {})) known.add(name);
    for (const d of this.registry.all()) for (const name of d.aircraft ?? []) known.add(name);
    if (aircraft) known.add(aircraft);
    return { aircraft, held: this.held, perAircraft: this.perAircraft, knownAircraft: [...known].sort(), aircraftNames: this.names, localMonitors: this.localMonitors?.() ?? [], localState: this.localState?.() ?? 'none', localOnTop: this.localOnTop?.() ?? true, localKnobs: this.localKnobs?.() ?? null, webBase: webBase(this.cfg.port) };
  }

  /// Where this layout is chosen, in words: 'screen 1' for all aircraft, 'screen 2 (Cessna 172, TBM 930)' for these.
  usesOf(layout) {
    const uses = [];
    for (const s of this.assignments) {
      const only = Object.entries(this.perAircraft).filter(([, m]) => m[s.id]?.kind === 'layout' && m[s.id].id === layout).map(([a]) => this.names[a] ?? a);
      if (s.steam === layout || s.glassLayout === layout) uses.push(`screen ${s.id}`);
      if (only.length) uses.push(`screen ${s.id} (${only.join(', ')})`);
    }
    return uses;
  }

  /// Replace the screen list (from the editor): any number of screens, each with an id (what a client
  /// is started with: --screen <id>), a name, a glass display (or a layout for glass cockpits) and a steam layout. Saved to disk.
  /// perAircraft (optional; left out = keep): { aircraft: { screen id: { kind: 'layout' | 'display', id } } }.
  /// onDefaults: this list was made from the default screens, while people's own could not be read (left out: not known).
  setAssignments(list, perAircraft, onDefaults) {
    if (!Array.isArray(list) || list.length < 1 || list.length > 16) throw new Error('need 1 to 16 screens');
    const next = list.map(cleanScreen);
    const ids = new Set(next.map((s) => s.id));
    if (ids.size !== next.length) throw new Error('screen ids must be unique');
    if (this.held) {
      this.load(1);
      if (this.held) throw new Error(`another program is using ${path.basename(this.file)}, so nothing can be saved: close it and try again`);
      onDefaults ??= true;
    }
    if (onDefaults) { // it would take the place of people's own: the window gets those
      this.last = '';
      this.update();
      throw new Error('your screens could not be read before, and now they can: look at what is there, then do it again');
    }
    const aircraft = cleanPerAircraft(perAircraft === undefined ? this.perAircraft : perAircraft, next);
    // Only what is written counts.
    replaceFile(this.file, JSON.stringify({ screens: next.map(({ id, name, glass, glassLayout, steam, local }) => ({ id, name, glass, glassLayout, steam, local })), aircraft }, null, 2), { tries: 2 });
    Object.assign(this, { assignments: next, perAircraft: aircraft });
    log.info(`screens: ${this.assignments.map((a) => `${a.id}=${a.glassLayout ? `layout ${a.glassLayout}` : a.glass ?? '-'}/${a.steam ?? '-'}`).join(' ')}`);
    for (const [a, m] of Object.entries(this.perAircraft)) log.info(`  ${a}: ${Object.entries(m).map(([sid, o]) => `${sid}=${o.kind} ${o.id}`).join(' ')}`);
    this.last = ''; // the editor needs the new choices even if no screen changes now
    this.update();
  }

  close() {
    clearInterval(this.timer);
  }
}

// Order for filling screens: PFD-like first, then MFD-like, then other primary displays; #1 before #2.
function rank(d) {
  const key = `${d?.id ?? ''} ${d?.tags?.[0] ?? ''}`;
  const n = Number(/#(\d+)/.exec(key)?.[1] ?? d?.copy ?? 0);
  const kind = /pfd/.test(key) ? 0 : /mfd|nd\b/.test(key) ? 1 : /eicas|ecam|ead/.test(key) ? 2 : 3;
  return kind * 100 + n;
}

function cleanScreen(s) {
  const id = String(s?.id ?? '').trim();
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(id)) throw new Error(`screen id '${id}' must be 1-32 chars: letters, digits, - or _`);
  const str = (v) => (v === null || v === undefined || v === '' ? null : String(v).slice(0, 64));
  // Shown on this PC by the local screen viewer (localScreens.mjs): a monitor and an area of it.
  const l = s.local;
  const local = l && Number.isInteger(l.monitor) && l.monitor >= 0 && l.monitor < 16
    ? { monitor: l.monitor, area: ['full', 'left', 'right', 'top', 'bottom'].includes(l.area) ? l.area : 'full', fit: ['contain', 'fill', 'cover'].includes(l.fit) ? l.fit : 'contain' }
    : null;
  return { id, name: String(s.name ?? `Screen ${id}`).slice(0, 60), glass: str(s.glass), glassLayout: str(s.glassLayout), steam: str(s.steam), local };
}

// Per-aircraft choices, keeping only screens that exist and well-formed entries.
function cleanPerAircraft(v, screens) {
  const ids = new Set(screens.map((s) => s.id));
  const out = {};
  if (!v || typeof v !== 'object') return out;
  for (const [aircraft, m] of Object.entries(v).slice(0, 500)) {
    const name = String(aircraft).trim().slice(0, 128);
    if (!name || !m || typeof m !== 'object') continue;
    const entry = {};
    for (const [sid, o] of Object.entries(m)) {
      if (!ids.has(sid) || !o || (o.kind !== 'layout' && o.kind !== 'display')) continue;
      const id = String(o.id ?? '').slice(0, 64);
      if (id) entry[sid] = { kind: o.kind, id };
    }
    if (Object.keys(entry).length) out[name] = entry;
  }
  return out;
}
