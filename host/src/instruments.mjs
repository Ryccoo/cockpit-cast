// Instrument log: which instruments each aircraft's cockpit holds, as reported by the Community hook
// (one list per instrument page). Used to find out what else can be captured as a glass display: every
// instrument the sim draws on a page is a candidate, captured or not.
//
// New instruments are written to the host log; the full record per aircraft is kept in
// <dataDir>/instruments.json and shown on the monitor page (GET /api/instruments).

import { EventEmitter } from 'node:events';
import path from 'node:path';
import { SavedFile } from './files.mjs';
import { makeLog } from './log.mjs';

const log = makeLog('instruments');
const SPLIT_WAIT_MS = 5000;

/// Forget copies whose page's connection closed (a reloaded page, the previous cockpit).
function dropClosed(pages) {
  for (const [k, c] of pages) if (c.from?.ws && c.from.ws.readyState > 1) pages.delete(k);
}

export class InstrumentLog extends EventEmitter {
  constructor({ dataDir, sim, hook, registry }) {
    super();
    this.sim = sim;
    this.registry = registry; // learns the big instruments as displays
    // Instruments in the cockpit now: key -> { at, page, texture, instrument }. Keyed by instrument,
    // not page: every instrument view in the sim has the same page path.
    this.live = new Map();
    // Copies of each key in this cockpit: key -> Map(place -> { from, panel, detail }). The place is the
    // hook's panel name ("vcockpit10", or "vcockpit05-2" for the second copy on one panel), or the page
    // connection for hooks that report none. Two or more are copies of one instrument (e.g. both MCDUs of
    // an A330): logged with their details, and split into one display each (DisplayRegistry.splitCopies).
    this.copies = new Map();
    // Splits wait SPLIT_WAIT_MS after the last report of a key, and run only if the aircraft stayed the
    // same meanwhile: right after a change the sim may still name the previous aircraft. key -> timer.
    this.splitTimers = new Map();
    this.byAircraft = {};
    this.saved = new SavedFile(path.join(dataDir, 'instruments.json'), {
      log,
      // (With what was seen while the file was in use.)
      take: (saved) => {
        const now = this.byAircraft;
        this.byAircraft = saved.aircraft ?? {};
        for (const [a, e] of Object.entries(now)) {
          const was = this.byAircraft[a], known = was?.instruments ?? {}, merged = { ...known };
          for (const [key, i] of Object.entries(e.instruments)) merged[key] = { ...i, size: i.size ?? known[key]?.size ?? null, firstSeen: known[key]?.firstSeen ?? i.firstSeen };
          this.byAircraft[a] = { ...e, firstSeen: was?.firstSeen ?? e.firstSeen, instruments: merged };
        }
      },
      give: () => JSON.stringify({ aircraft: this.byAircraft }, null, 2),
    });
    this.aircraft = null;
    this.changedAt = 0; // last time an instrument was added to the loaded cockpit
    this.saveTimer = null;
    hook.on('instruments', (r) => this.onReport(r));
    sim.on('status', () => this.syncAircraft());
  }

  /// Follow the sim's aircraft. On a change, pages reported more than a few seconds earlier belonged to
  /// the previous cockpit and are dropped; pages that reported before the name was known are filed now.
  syncAircraft() {
    const a = this.sim.status().aircraft;
    if (!a || a === this.aircraft) return;
    if (this.aircraft !== null) {
      for (const [k, r] of this.live) if (Date.now() - r.at > 5000) this.live.delete(k);
    }
    this.aircraft = a;
    this.registry.setAircraft?.(a);
    // Pages that reported before the name was known keep counting (they do not report again unless
    // something changes); the previous cockpit's pages are closed by now and drop out.
    for (const [key, pages] of this.copies) {
      dropClosed(pages);
      if (pages.size < 2) this.copies.delete(key);
      else this.scheduleSplit(key);
    }
    for (const r of this.live.values()) this.record(r.page, { texture: r.texture, instruments: [r.instrument] });
    this.emit('change');
  }

  onReport({ page, texture, instruments, from = null }) {
    this.syncAircraft();
    const at = Date.now();
    for (const i of instruments) {
      if (!this.live.has(i.key)) this.changedAt = at;
      this.live.set(i.key, { at, page, texture, instrument: i });
      try {
        this.registry.consider(i, this.aircraft);
      } catch (e) {
        log.warn(`cannot add <${i.key}> as a display: ${e.message}`);
      }
      if (from) this.noteCopy(i, from);
    }
    this.record(page, { texture, instruments });
    this.emit('change');
  }

  noteCopy(i, from) {
    const pages = this.copies.get(i.key) ?? new Map();
    this.copies.set(i.key, pages);
    dropClosed(pages);
    const place = i.panel ?? from;
    const known = pages.has(place);
    pages.set(place, { from, panel: i.panel ?? null, detail: i.detail ?? null });
    if (pages.size < 2) return;
    const all = [...pages.values()];
    const panels = all.map((c) => c.panel).filter(Boolean);
    const split = new Set(panels).size === all.length;
    if (!known) {
      const list = all.map((c, n) => `  copy ${n + 1}: ${c.detail ?? '(no detail: older hook)'}`).join('\n');
      log.info(
        `${this.aircraft ?? 'cockpit'}: ${pages.size} copies of <${i.key}>` +
          (split ? `, at ${panels.join(', ')}: one display each` : '; CockpitCast shows only one of them') +
          `:\n${list}`,
      );
    }
    // Again on every report: the display may be learned only once its size is known.
    if (split) this.scheduleSplit(i.key);
  }

  /// Split a key's copies by panel once the aircraft has stayed the same for SPLIT_WAIT_MS.
  scheduleSplit(key) {
    clearTimeout(this.splitTimers.get(key));
    const aircraft = this.aircraft;
    const timer = setTimeout(() => {
      this.splitTimers.delete(key);
      if (!aircraft || aircraft !== this.aircraft) return; // a change schedules it again
      const pages = this.copies.get(key);
      if (!pages) return;
      dropClosed(pages);
      const panels = [...pages.values()].map((c) => c.panel).filter(Boolean);
      if (panels.length < 2 || new Set(panels).size !== pages.size) return;
      try {
        this.registry.splitCopies?.(key, panels, aircraft);
      } catch (e) {
        log.warn(`cannot split <${key}> by panel: ${e.message}`);
      }
    }, SPLIT_WAIT_MS);
    timer.unref?.();
    this.splitTimers.set(key, timer);
  }

  record(page, { texture, instruments }) {
    const name = this.aircraft;
    if (!name) return; // filed once the aircraft is known (syncAircraft)
    const now = new Date().toISOString();
    const entry = (this.byAircraft[name] ??= { firstSeen: now, instruments: {} });
    entry.lastSeen = now;
    for (const i of instruments) {
      const prev = entry.instruments[i.key];
      const next = {
        key: i.key,
        tag: i.tag,
        url: i.url,
        templateID: i.templateID,
        identifier: i.identifier,
        details: [...new Set([...(prev?.details ?? []), ...(i.detail ? [i.detail] : [])])].slice(-4),
        size: i.w && i.h ? `${i.w}x${i.h}` : (prev?.size ?? null),
        page,
        pageSize: texture ? `${texture.w}x${texture.h}` : null,
        capturedAs: this.capturedAs(i.panel ? `${i.key}@${i.panel}` : i.key),
        firstSeen: prev?.firstSeen ?? now,
      };
      if (!prev) {
        log.info(
          `${name}: <${i.key}> ${next.size ?? '?'} ` +
            (next.capturedAs ? `(display ${next.capturedAs})` : '(not a display)') +
            (i.url ? ` ${i.url}` : ''),
        );
      }
      entry.instruments[i.key] = { ...next, lastSeen: now };
    }
    this.scheduleSave();
  }

  /// The loaded cockpit's instruments as reported so far, and when that list last grew.
  cockpit() {
    return { aircraft: this.aircraft, instruments: [...this.live.values()].map((r) => r.instrument), changedAt: this.changedAt };
  }

  capturedAs(key) {
    return this.registry.byKey(key)?.id ?? null;
  }

  scheduleSave() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.save();
    }, 5000);
  }

  save() { this.saved.save(); }

  /// For the API and the monitor page: the cockpit loaded now (largest first), plus everything seen before.
  report() {
    const current = [];
    for (const r of this.live.values()) {
      current.push({
        ...r.instrument,
        page: r.page,
        pageSize: r.texture ? `${r.texture.w}x${r.texture.h}` : null,
        capturedAs: this.capturedAs(r.instrument.key),
        ageSec: Math.round((Date.now() - r.at) / 1000),
      });
    }
    current.sort((a, b) => b.w * b.h - a.w * a.h);
    return { aircraft: this.aircraft, current, byAircraft: this.byAircraft };
  }

  close() {
    for (const t of this.splitTimers.values()) clearTimeout(t);
    this.splitTimers.clear();
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
      this.save();
    }
  }
}
