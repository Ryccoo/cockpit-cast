// Display catalog for the layout editor's Insert window: every glass display this computer has seen,
// grouped by the aircraft it was seen in (one display can belong to several aircraft), plus the
// displays in the cockpit loaded now.
//
// It also keeps the last picture of each display (<dataDir>/thumbs/<id>.jpg), so displays of aircraft not
// loaded now still show a picture and their parts can be picked with the sim closed. Served at
// /thumb/<id>.jpg. A picture is taken (wanted()) of all displays in the loaded cockpit when a person asks
// (refresh()), and, only while an editor is open (setViewers), by itself of one that has none yet.
// A display that a screen or device shows gets a new one from those frames, at most once a minute.
//
// Emits 'change' (debounced) when the catalog changes, 'wanted' when wanted() changes.

import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { makeLog } from './log.mjs';

const log = makeLog('catalog');
const SAVE_EVERY_MS = 60_000;
// Skip the first seconds of a page in the sim: its display is often still loading, and copies of one instrument
// get a display each only some seconds after they appear (instruments.mjs).
const SETTLE_MS = 15_000;
const GIVE_UP_MS = 60_000; // all displays of a big cockpit take turns meanwhile (captureConfig.mjs)
// A display without a picture is looked at again by itself: sooner when it was dark, later when nothing came.
const DARK_MS = 60_000;
const SILENT_MS = 10 * 60_000;
const TAKE_FPS = 0.5; // below 1: they take the turns of previews, and screens and devices keep their displays

export class DisplayCatalog extends EventEmitter {
  constructor({ registry, instruments, hook, sim, hub, dataDir }) {
    super();
    this.registry = registry;
    this.instruments = instruments;
    this.hook = hook;
    this.sim = sim;
    this.dir = path.join(dataDir, 'thumbs');
    this.thumbAt = new Map(); // id -> ms of the saved picture
    this.since = new Map(); // id -> ms since when the loaded cockpit has it
    this.saving = new Set();
    this.timer = null;
    this.taking = new Map(); // id -> { at: ms since when a new picture is wanted, asked: a person wants it }
    this.again = new Map(); // id -> ms: before this, not looked at again by itself
    this.missed = new Set(); // ids of which a person asked for a picture and got none
    this.saveAgain = 0; // ms: a picture could not be written, so before this only those that are wanted are tried
    this.viewers = 0; // editors subscribed to the catalog
    this.sweepTimer = setInterval(() => this.sweep(), 5_000);
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      for (const f of fs.readdirSync(this.dir)) {
        const m = /^(.+)\.jpg$/.exec(f);
        if (m) this.thumbAt.set(m[1], fs.statSync(path.join(this.dir, f)).mtimeMs);
      }
    } catch (e) {
      log.warn(`cannot read ${this.dir}: ${e.message}`);
    }
    hub.on('frame', (d) => this.onFrame(d));
    hub.on('same', (d) => this.taking.has(d.id) && this.onFrame(d)); // it did not change since d.frame
    registry.on('change', () => {
      this.dropForgotten();
      this.changed();
    });
    instruments.on('change', () => this.changed());
    hook.on('status', () => {
      this.changed();
      this.sweep();
    });
    sim.on('status', () => this.changed());
    this.dropForgotten();
  }

  changed() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      const json = JSON.stringify(this.build());
      if (json === this.last) return;
      this.last = json;
      this.emit('change');
    }, 500);
  }

  /// The saved picture of a display, or null.
  thumbFile(id) {
    return this.thumbAt.has(id) ? path.join(this.dir, `${id}.jpg`) : null;
  }

  onFrame(d) {
    const now = Date.now(), taking = this.taking.has(d.id);
    if (this.saving.has(d.id) || !this.registry.get(d.id)) return;
    if (!taking && (now - (this.thumbAt.get(d.id) ?? 0) < SAVE_EVERY_MS || now < this.saveAgain || !this.settled(d.id, now))) return;
    // The client frame is a CLF1 header (21 bytes + id) followed by the JPEG.
    const jpeg = d.frame.subarray(21 + Buffer.byteLength(d.id, 'ascii'));
    // A tiny JPEG is an (almost) blank picture: a display still booting or switched off. Keep the
    // previous picture. (A booting G1000 PFD: 13 KB at 1024x768; showing: 100+ KB.)
    if (jpeg.length < (d.width * d.height) / 40) return this.noPicture(d.id, DARK_MS);
    const file = path.join(this.dir, `${d.id}.jpg`);
    const first = !this.thumbAt.has(d.id), replace = () => fs.promises.rename(`${file}.tmp`, file);
    this.saving.add(d.id);
    fs.promises
      .writeFile(`${file}.tmp`, jpeg)
      .then(() => replace().catch(() => new Promise((r) => setTimeout(r, 200)).then(replace))) // read by someone just then
      .then(() => {
        this.thumbAt.set(d.id, now);
        if (this.missed.delete(d.id) || first || taking) this.changed();
        if (this.taking.delete(d.id)) this.emit('wanted');
      })
      .catch((e) => {
        log.warn(`cannot save picture of ${d.id}: ${e.message}`);
        this.saveAgain = now + SAVE_EVERY_MS;
        this.noPicture(d.id, SILENT_MS);
      })
      .finally(() => this.saving.delete(d.id));
  }

  /// A display that gave none: dark, or nothing came.
  noPicture(id, wait) {
    if (!this.taking.has(id)) return;
    if (this.taking.get(id).asked) this.missed.add(id);
    this.taking.delete(id);
    this.again.set(id, Date.now() + wait);
    this.emit('wanted');
    this.changed();
  }

  /// Displays to capture for a picture: id -> fps (merged into the clients' subscriptions).
  wanted() {
    return new Map([...this.taking.keys()].map((id) => [id, TAKE_FPS]));
  }

  /// Number of editors open (catalog subscribers). Pictures are taken by themselves only while there is one.
  setViewers(n) {
    if (n === this.viewers) return;
    this.viewers = n;
    this.sweep();
  }

  settled(id, now) {
    return now - (this.since.get(id) ?? now) >= SETTLE_MS;
  }

  /// New pictures of all displays in the loaded cockpit: a person asked for them.
  refresh() {
    this.missed.clear();
    this.sweep(this.hook.present());
    this.last = null; // the editor waits for an answer, also when all displays are dark
    this.changed();
  }

  /// Looks which pictures are to be taken. ask: displays that a person wants one of now.
  sweep(ask = new Set()) {
    const now = Date.now(), present = this.hook.present(), before = JSON.stringify([...this.taking]);
    for (const id of this.since.keys()) if (!present.has(id)) for (const m of [this.since, this.missed]) m.delete(id);
    for (const id of present) if (!this.since.has(id)) this.since.set(id, now);
    for (const [id, { at, asked }] of this.taking) {
      if ((!this.viewers && !asked) || !present.has(id) || !this.registry.get(id)) this.taking.delete(id);
      else if (now - at > GIVE_UP_MS) this.noPicture(id, SILENT_MS);
    }
    if (this.viewers)
      for (const id of present) {
        if (!this.registry.get(id)) continue;
        const missing = !this.thumbAt.has(id) && this.settled(id, now) && now >= (this.again.get(id) ?? 0);
        if (ask.has(id)) this.taking.set(id, { at: now, asked: true });
        else if (missing && !this.taking.has(id)) this.taking.set(id, { at: now, asked: false });
      }
    if (JSON.stringify([...this.taking]) === before) return;
    this.emit('wanted');
    this.changed();
  }

  close() {
    clearInterval(this.sweepTimer);
    clearTimeout(this.timer);
  }

  dropForgotten() {
    const ids = new Set(this.registry.ids());
    for (const id of [...this.thumbAt.keys()]) {
      if (ids.has(id)) continue;
      this.thumbAt.delete(id);
      fs.promises.rm(path.join(this.dir, `${id}.jpg`), { force: true }).catch(() => {});
    }
  }

  /// {
  ///   simRunning, aircraft (loaded now, or null), present: [ids in the loaded cockpit],
  ///   taking: how many pictures that a person asked for are still to come, missed: [ids that gave none],
  ///   aircraftList: [{ name, lastSeen, displays: [ids] }] (most recently flown first),
  ///   displays: { id: { name, primary, size, builtIn, thumbAt, aircraft: [names] } }
  /// }
  build() {
    const s = this.sim.status();
    const present = [...this.hook.present()];
    const current = s.connected ? this.instruments.aircraft : null;
    const byAircraft = new Map(); // name -> { lastSeen, ids: Set }
    const note = (name, id, lastSeen) => {
      if (!name || !id) return;
      const a = byAircraft.get(name) ?? { lastSeen: lastSeen ?? '', ids: new Set() };
      if (lastSeen && lastSeen > a.lastSeen) a.lastSeen = lastSeen;
      a.ids.add(id);
      byAircraft.set(name, a);
    };
    // The instrument log knows every instrument of every aircraft flown; map each to its display.
    for (const [name, entry] of Object.entries(this.instruments.byAircraft)) {
      for (const i of Object.values(entry.instruments ?? {})) note(name, this.registry.byKey(i.key)?.id, entry.lastSeen);
    }
    // Learned displays also remember their aircraft (covers logs from before the instrument log existed).
    for (const d of this.registry.all()) for (const name of d.aircraft ?? []) note(name, d.id, null);
    if (current) for (const id of present) note(current, id, new Date().toISOString());

    const displays = {};
    for (const d of this.registry.all()) {
      displays[d.id] = {
        name: d.name ?? d.id.toUpperCase(),
        primary: d.primary !== false,
        size: d.size ?? null,
        builtIn: !!d.builtIn,
        thumbAt: this.thumbAt.get(d.id) ?? null,
        aircraft: [],
      };
    }
    const aircraftList = [...byAircraft]
      .map(([name, a]) => ({ name, lastSeen: a.lastSeen || null, displays: [...a.ids].filter((id) => displays[id]) }))
      .filter((a) => a.displays.length)
      .sort((a, b) => (b.lastSeen ?? '').localeCompare(a.lastSeen ?? '') || a.name.localeCompare(b.name));
    for (const a of aircraftList) for (const id of a.displays) displays[id].aircraft.push(a.name);
    return { simRunning: !!s.connected, aircraft: current, present: present.filter((id) => displays[id]), taking: [...this.taking.values()].filter((t) => t.asked).length, missed: present.filter((id) => this.missed.has(id)), aircraftList, displays };
  }
}
