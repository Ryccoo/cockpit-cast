// Gauge layouts, shared by all clients. Stored in %LOCALAPPDATA%\CockpitCast\layouts.json; the
// defaults in host/defaults/layouts.json are used until the user saves their own.
//
// Layout: { id, name, width, height, theme?, gauges: [ { id, type, x, y, w, h, options, group? } ] }
// They are drawn in this order, the last one on top. group: a name that items share which the editor moves as one
// (public/arrange.js); screens do not use it.
// Items are steam gauges (drawn by the client from sim data) or 'glass': a captured display, or part of
// one, with options { display, crop?: { x, y, w, h } as fractions of the picture, fit?: contain|cover|fill };
// or controls that press cockpit controls (event names: public/cockpit-events.js):
//   'button'  options { label (a line break puts a small first line over a big second, e.g. NOSE / UP), event,
//             round?, icon?: 'swap' | 'direct' | 'up' (a softkey's triangle) }
//   'knob'    options { label?, outer: { inc, dec }, inner?: { inc, dec }, push? }: a single or dual
//             concentric knob (tap switches ring, drag turns it, long press pushes)
// or 'component': one people built themselves (components.mjs), with options { component: id, values: { field: value } }, and
// where it has other values in other aircraft also?: [{ values, for? }] and for? (public/components.js);
// (a steam gauge can have other settings in other aircraft too: also?: [{ options, for }], options being all its settings;)
// or parts of a bezel's look: 'panel' options { style: 'bezel' | 'frame' | 'recess', color? } (the plate, a raised
// frame section of it, and the opening a glass item sits in) and 'label' options { text (with line breaks), size (layout
// units), align: left | center | right, color? }. Colours are '#rrggbb'; left out: the usual one.
// Coordinates are in the layout's own units (e.g. 1200 x 800); clients scale the whole layout to fit
// their screen, keeping its shape.

import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeLog } from './log.mjs';
import { parseEvent } from './control.mjs';

const log = makeLog('layouts');
const DEFAULTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'defaults', 'layouts.json');
// Default layouts of versions before the list below was kept in layouts.json (defaultsSeen).
const FIRST_DEFAULTS = ['six-pack', 'engine-radios'];
// A fingerprint of a default layout as it was delivered: a saved copy with the same fingerprint was never
// edited, so a newer version of that default may replace it.
const fingerprint = (l) => crypto.createHash('sha1').update(JSON.stringify(l)).digest('hex');
const GAUGE_TYPES = new Set(['asi', 'attitude', 'altimeter', 'turn', 'heading', 'vsi', 'dial', 'cdi', 'hsi', 'adf', 'clock', 'glass', 'button', 'knob', 'panel', 'label', 'component']);

const seenNow = (defaults) => Object.fromEntries(defaults.map((d) => [d.id, fingerprint(d)]));
/// The list with these in it, each in the place of the one with its id.
const withThese = (list, these) => [...list.map((l) => these.findLast((x) => x.id === l.id) ?? l), ...these.filter((x, i) => !list.some((l) => l.id === x.id) && these.findLastIndex((y) => y.id === x.id) === i)];
/// Another program has the file open.
const IN_USE = ['EBUSY', 'EPERM', 'EACCES'];
/// Does this, and again for a moment while another program (a backup, a virus scanner) has the file open.
const patiently = (tries, f) => {
  for (let n = 1; ; n++) {
    try { return f(); } catch (e) {
      if (n >= tries || !IN_USE.includes(e.code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
};
/// What the rest of the host relies on; a file changed by hand may not have it.
const isObject = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
const wholeLayout = (l) => (typeof l?.id === 'string' && Array.isArray(l.gauges) && l.gauges.every((g) => isObject(g) && (g.type === 'component' ? isObject(g.options?.values) : wholeSets(g.options?.also))) ? l : null);
/// The settings of a gauge for other aircraft.
const wholeSets = (also) => also === undefined || (Array.isArray(also) && also.every((a) => isObject(a?.options) && Array.isArray(a.for)));

/// Also the store of components (components.mjs): what: its name in messages, key: the list's name in the file,
/// first: the defaults of versions that did not write down which ones a PC had, whole: an entry of the file as the host
/// can use it, or null when it is damaged, comesBack: a damaged default is replaced by the one that was delivered.
export class LayoutStore extends EventEmitter {
  constructor(dataDir, { file = 'layouts.json', key = 'layouts', what = 'layout', defaults = DEFAULTS, first = FIRST_DEFAULTS, validate: check = validate, whole = wholeLayout, comesBack = true } = {}) {
    super();
    Object.assign(this, { key, what, delivered: fs.readFileSync(defaults, 'utf8'), first, validate: check, whole, comesBack });
    this.held = false; // the file could be neither read nor set aside: nothing may be written over it
    this.file = path.join(dataDir, file);
    this.defaultsSeen = {}; // default layout id -> fingerprint as delivered (null: unknown)
    this.layouts = this.load();
    this.lookAgain();
  }

  defaults() {
    return JSON.parse(this.delivered)[this.key];
  }

  // Saved layouts, updated with the default layouts of a newer version: a default this PC has not had yet
  // is added (one the user deleted stays deleted), and an unedited copy of an older default is replaced
  // by the newer one (an edited copy is kept as it is).
  load(tries = 10) {
    const defaults = this.defaults(), aside = this.file.replace(/\.json$/, `.unreadable-${Date.now()}.json`);
    this.held = false;
    try {
      if (fs.existsSync(this.file)) {
        const j = JSON.parse(patiently(tries, () => fs.readFileSync(this.file, 'utf8')));
        if (!Array.isArray(j?.[this.key])) throw new Error(`there is no list of ${this.what}s in it`);
        const checked = j[this.key].map(this.whole), whole = checked.filter(Boolean), broken = checked.length - whole.length;
        if (broken) {
          fs.copyFileSync(this.file, aside);
          log.warn(`${broken} ${this.what}(s) in ${this.file} are damaged and left out; the file as it was is kept as ${path.basename(aside)}`);
        }
        {
          // Older files: a list of ids (whether a copy was edited is unknown), or nothing at all.
          const seen = Array.isArray(j.defaultsSeen) ? Object.fromEntries(j.defaultsSeen.map((id) => [id, null]))
            : j.defaultsSeen && typeof j.defaultsSeen === 'object' ? { ...j.defaultsSeen }
            : Object.fromEntries(this.first.map((id) => [id, null]));
          if (this.comesBack) j[this.key].forEach((l, i) => { if (!checked[i]) delete seen[l?.id]; });
          const layouts = whole;
          const added = [], updated = [];
          for (const d of defaults) {
            const now = fingerprint(d);
            const i = layouts.findIndex((l) => l.id === d.id);
            if (!(d.id in seen)) {
              if (i < 0) { layouts.push(d); added.push(d.name); }
            } else if (i >= 0 && seen[d.id] && seen[d.id] !== now && fingerprint(layouts[i]) === seen[d.id]) {
              layouts[i] = d;
              updated.push(d.name);
            } else if (i < 0 || seen[d.id] === now || fingerprint(layouts[i]) !== seen[d.id]) {
              continue; // deleted, current, or edited: leave its fingerprint as it is
            }
            seen[d.id] = now;
          }
          this.layouts = layouts;
          this.defaultsSeen = seen;
          if (broken || added.length || updated.length || JSON.stringify(seen) !== JSON.stringify(j.defaultsSeen)) {
            // A failed write must not lose the layouts just read: keep them, and write on the next save.
            try {
              this.persist();
            } catch (e) {
              log.warn(`cannot write ${this.file} (${e.message}); the ${this.what}s are kept and written on the next change`);
            }
            if (added.length) log.info(`added new default ${this.what}s: ${added.join(', ')}`);
            if (updated.length) log.info(`updated default ${this.what}s to a newer version: ${updated.join(', ')}`);
          }
          return layouts;
        }
      }
    } catch (e) {
      // The next save would write over it: it is kept under another name. (One that is only in use stays where it is.)
      this.held = IN_USE.includes(e.code);
      if (!this.held) try { fs.renameSync(this.file, aside); } catch { this.held = true; }
      if (tries > 1 || !this.held) log.warn(`cannot read ${this.file} (${e.message}); the default ${this.what}s are used, and ${this.held ? 'nothing is saved until it can be read' : `it is kept as ${path.basename(aside)}`}`);
    }
    this.defaultsSeen = seenNow(defaults);
    return defaults;
  }

  /// Before a change: a file that could not be read is read now, or the change is refused. People saw the defaults until
  /// now, so a change they made on those is refused too, once: it could take the place of something of their own.
  /// fits: it is right whatever the file has.
  ready(fits = false) {
    if (!this.held) return;
    this.layouts = this.load(1);
    if (this.held) throw new Error(`another program is using ${path.basename(this.file)}, so nothing can be saved: close it and try again`);
    log.info(`${this.file} can be read again`);
    this.emit('change', this.layouts); // the screens showed the defaults
    if (!fits) throw new Error(`your ${this.what}s could not be read before, and now they can: look at what is there, then do it again`);
  }

  /// While the file cannot be read: tries again, so that people see their own layouts as soon as it can.
  lookAgain(every = 3000) {
    if (!this.held) return;
    const timer = setInterval(() => {
      try { this.ready(true); } catch { return; }
      clearInterval(timer);
    }, every);
    timer.unref();
  }

  /// Writes these, and only then they are the ones that count.
  persist(layouts = this.layouts, defaultsSeen = this.defaultsSeen) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    const text = JSON.stringify({ [this.key]: layouts, defaultsSeen }, null, 2);
    try {
      patiently(5, () => { fs.writeFileSync(tmp, text, { flush: true }); fs.renameSync(tmp, this.file); });
    } catch (e) {
      throw IN_USE.includes(e.code) ? new Error(`${path.basename(this.file)} cannot be written, probably because another program is using it: close it and try again`) : e;
    }
    Object.assign(this, { layouts, defaultsSeen });
    this.emit('change', this.layouts);
  }

  list() {
    return this.layouts;
  }

  /// Add or replace a layout (by id). Throws with a readable message if it is not valid.
  save(layout) {
    return this.saveAll([layout])[0];
  }

  /// More of them at once: all or none, written and told once.
  saveAll(layouts) {
    const all = layouts.map((l) => this.validate(l));
    if (!all.length) return all;
    this.ready();
    this.persist(withThese(this.layouts, all));
    for (const clean of all) log.info(`saved ${this.what} "${clean.name}" (${(clean.gauges ?? clean.parts).length} ${clean.gauges ? 'gauges' : 'parts'})`);
    return all;
  }

  /// Fields of components have other short names now, [{ id, renamed: { old: new } }]: the layouts keep what they said for them.
  renameFields(list) {
    const all = new Map(list.map(({ id, renamed }) => [id, new Map(Object.entries(renamed ?? {}).filter(([a, b]) => FIELD.test(a) && FIELD.test(b) && a !== b))]).filter(([, names]) => names.size));
    if (!all.size) return;
    this.ready(true);
    let changed = false;
    const layouts = this.layouts.map((l) => ({ ...l, gauges: l.gauges.map((g) => {
      const { options } = g, names = g.type === 'component' && all.get(options.component);
      if (!names || !valuesIn(options).some((values) => Object.keys(values).some((k) => names.has(k)))) return g;
      const fresh = new Set(names.values());
      changed = true;
      return { ...g, options: withValues(options, (values) => Object.fromEntries(Object.entries(values).filter(([k]) => names.has(k) || !fresh.has(k)).map(([k, v]) => [names.get(k) ?? k, v]))) };
    }) }));
    if (changed) this.persist(layouts);
  }

  /// Puts the list in this order; ids that are not named stay behind the others.
  order(ids) {
    this.ready();
    const place = new Map((Array.isArray(ids) ? ids : []).map((id, i) => [id, i])), at = (l) => place.get(l.id) ?? Infinity;
    const sorted = [...this.layouts].sort((a, b) => (at(a) === at(b) ? 0 : at(a) - at(b)));
    if (sorted.some((l, i) => l !== this.layouts[i])) this.persist(sorted);
  }

  delete(id) {
    this.ready();
    if (!this.layouts.some((l) => l.id === id)) throw new Error(`no ${this.what} '${id}'`);
    this.persist(this.layouts.filter((l) => l.id !== id));
    log.info(`deleted ${this.what} ${id}`);
  }

  /// What came with CockpitCast, by id: 'same' as it came (also when it was saved with its settings in another order),
  /// 'changed' or 'deleted' here.
  readyMade() {
    const ordered = (_k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v), text = (l) => JSON.stringify(l, ordered);
    return Object.fromEntries(this.defaults().map((d) => { const l = this.layouts.find((x) => x.id === d.id); return [d.id, !l ? 'deleted' : fingerprint(l) === fingerprint(d) || text(l) === text(this.validate(d)) ? 'same' : 'changed']; }));
  }

  /// Puts these back as they came.
  restore(ids) {
    this.ready();
    const all = this.defaults().filter((x) => ids.includes(x.id));
    this.persist(withThese(this.layouts, all), { ...this.defaultsSeen, ...seenNow(all) });
    log.info(`${all.length} ready-made ${this.what}(s) put back as they came`);
  }

  /// All that came with CockpitCast is as it came again. One that was changed here stays too, as a copy. (What goes to
  /// it by its id, a screen or a page button, gets the ready-made one.)
  /// Returns { ids: that were put back, copies: [{ of: id, name }] }.
  restoreAll() {
    this.ready();
    const here = this.readyMade(), all = this.defaults(), ids = all.map((d) => d.id).filter((id) => here[id] !== 'same');
    const changed = all.filter((d) => here[d.id] === 'changed'), copies = changed.map((d) => {
      const l = this.layouts.find((x) => x.id === d.id);
      let { name } = l;
      if (name === d.name) for (let n = 1; this.layouts.some((x) => x.name === name); n++) name = `${d.name} (yours${n > 1 ? ` ${n}` : ''})`;
      return { ...l, id: this.freeId(l.id), name };
    });
    this.persist(withThese(this.layouts, [...all, ...copies]), { ...this.defaultsSeen, ...seenNow(all) });
    log.info(`${ids.length} ready-made ${this.what}(s) put back as they came, ${copies.length} changed one(s) kept as a copy`);
    return { ids, copies: copies.map(({ name }, i) => ({ of: changed[i].id, name })) };
  }

  /// This id, or the first free one after it: my-panel, my-panel-2, ...
  /// taken: ids that are about to be used too.
  freeId(id, taken = new Set()) {
    let free = id;
    for (let n = 2; taken.has(free) || this.layouts.some((l) => l.id === free); n++) free = `${id.slice(0, 58)}-${n}`;
    return free;
  }
}

function glassOptions(o, i) {
  const display = String(o?.display ?? '').slice(0, 64);
  if (!display) throw new Error(`item ${i + 1}: glass item needs a display`);
  const out = { display, fit: ['contain', 'cover', 'fill'].includes(o.fit) ? o.fit : 'contain' };
  const c = o.crop;
  if (c && typeof c === 'object') {
    const f = (v) => Math.min(1, Math.max(0, Number(v) || 0));
    const x = f(c.x), y = f(c.y), w = Math.min(f(c.w), 1 - x), h = Math.min(f(c.h), 1 - y);
    if (w >= 0.01 && h >= 0.01 && !(x === 0 && y === 0 && w === 1 && h === 1)) out.crop = { x, y, w, h };
  }
  return out;
}

function buttonOptions(o, i) {
  const event = String(o?.event ?? '');
  if (!parseEvent(event)) throw new Error(`item ${i + 1}: a button needs a cockpit event name (letters, digits, _ : . # -)`);
  const out = { label: String(o.label ?? '').slice(0, 24), event };
  if (o.round === true) out.round = true;
  if (['swap', 'direct', 'up'].includes(o.icon)) out.icon = o.icon;
  return out;
}

function knobOptions(o, i) {
  const ev = (v, what) => {
    const e = String(v ?? '');
    if (!parseEvent(e)) throw new Error(`item ${i + 1}: the knob's ${what} needs a cockpit event name`);
    return e;
  };
  const ring = (r, name) => ({ inc: ev(r?.inc, `${name} ring (turn right)`), dec: ev(r?.dec, `${name} ring (turn left)`) });
  const out = { label: String(o?.label ?? '').slice(0, 24), outer: ring(o?.outer, 'outer') };
  if (o?.inner && (o.inner.inc || o.inner.dec)) out.inner = ring(o.inner, 'inner');
  if (o?.push) out.push = ev(o.push, 'push');
  return out;
}

const colorOption = (c) => (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? { color: c.toLowerCase() } : {});

function panelOptions(o) {
  return { style: ['recess', 'frame'].includes(o?.style) ? o.style : 'bezel', ...colorOption(o?.color) };
}

function labelOptions(o) {
  const size = Number(o?.size);
  return {
    text: String(o?.text ?? '').slice(0, 200),
    size: Number.isFinite(size) ? Math.min(200, Math.max(6, size)) : 22,
    align: ['left', 'right'].includes(o?.align) ? o.align : 'center',
    ...colorOption(o?.color),
  };
}

// The settings of an instrument (public/gauges.js): numbers, words, switches, pairs of numbers and coloured arcs.
// Layouts come from other people too: nothing else gets in.
const NUMERIC = new Set(['min', 'max', 'majorStep', 'minorStep', 'labelScale', 'decimals', 'vne', 'nav', 'from', 'to']);
function settings(o, inner = false) {
  const out = {}, isNumber = (v) => v !== '' && v !== null && typeof v !== 'boolean' && Number.isFinite(Number(v));
  for (const [k, v] of Object.entries(o && typeof o === 'object' ? o : {}).slice(0, 32)) {
    if (!/^[a-z]\w{0,31}$/i.test(k)) continue;
    if (NUMERIC.has(k)) { if (!Array.isArray(v) && isNumber(v)) out[k] = Number(v); }
    else if (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) out[k] = v;
    else if (typeof v === 'string') out[k] = v.slice(0, 80);
    else if (k === 'arcs' && !inner && Array.isArray(v)) out.arcs = v.slice(0, 24).map((a) => settings(a, true));
    else if (Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === 'number' && Number.isFinite(n))) out[k] = [...v];
  }
  return out;
}
/// Its settings, and those for other aircraft: { ..., also?: [{ options, for }] }.
function gaugeOptions(o) {
  const { also: _, ...own } = settings(o), also = list16(o?.also).map((a) => ({ options: settings(a?.options), ...forAircraft(a?.for) })).filter((a) => a.for);
  return { ...own, ...(also.length ? { also } : {}) };
}

const FIELD = /^[a-z][a-z0-9_]{0,31}$/; // the short name of a component's field
function fieldValues(o) {
  const values = {};
  for (const [k, v] of Object.entries(o ?? {}).slice(0, 24)) if (FIELD.test(k)) values[k] = String(v ?? '').slice(0, 400);
  return values;
}
/// What a component on a layout, or a control in a component, has for other aircraft: { also?, for? }.
export const MAX_ALSO = 16;
const list16 = (v) => (Array.isArray(v) ? v : []).slice(0, MAX_ALSO);
function forAircraft(v) {
  const list = [...new Set((Array.isArray(v) ? v : []).filter((n) => typeof n === 'string' && n.trim()).map((n) => n.trim().slice(0, 128)))].slice(0, 64);
  return list.length ? { for: list } : {};
}
export function otherAircraft(o) {
  const also = list16(o?.also).map((a) => ({ values: fieldValues(a?.values), ...forAircraft(a?.for) }));
  return { ...(also.length ? { also } : {}), ...forAircraft(o?.for) };
}
/// All the values of a component on a layout: its own, and those for other aircraft.
export const valuesIn = (options) => [options.values, ...(Array.isArray(options.also) ? options.also : []).map((a) => a?.values ?? {})];
/// The same options, with each of those as change(values) makes it.
export const withValues = (options, change) => ({ ...options, values: change(options.values), ...(Array.isArray(options.also) ? { also: options.also.map((a) => ({ ...a, values: change(a?.values ?? {}) })) } : {}) });
function componentOptions(o, i) {
  const component = String(o?.component ?? '').slice(0, 64);
  if (!component) throw new Error(`item ${i + 1}: which component?`);
  return { component, values: fieldValues(o.values), ...otherAircraft(o) };
}

const OPTIONS = { glass: glassOptions, button: buttonOptions, knob: knobOptions, panel: panelOptions, label: labelOptions, component: componentOptions };

function validate(l) {
  if (!l || typeof l !== 'object') throw new Error('layout must be an object');
  const id = String(l.id ?? '').trim();
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id)) throw new Error('layout id must be 1-64 chars: a-z, 0-9, - or _');
  const num = (v, name, lo, hi) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(`${name} must be a number from ${lo} to ${hi}`);
    return n;
  };
  const width = num(l.width, 'width', 100, 10000);
  const height = num(l.height, 'height', 100, 10000);
  // (Not the glass items that belong to a component: expand() in components.mjs makes those for screens.)
  const own = Array.isArray(l.gauges) ? l.gauges.filter((g) => g?.of === undefined) : null;
  if (!own || own.length > 128) throw new Error('gauges must be a list of at most 128');
  const gauges = own.map((g, i) => {
    if (!GAUGE_TYPES.has(g?.type)) throw new Error(`gauge ${i + 1}: unknown type '${g?.type}'`);
    return {
      id: String(g.id ?? `g${i + 1}`).slice(0, 64),
      type: g.type,
      x: num(g.x, `gauge ${i + 1} x`, -width, width * 2),
      y: num(g.y, `gauge ${i + 1} y`, -height, height * 2),
      w: num(g.w, `gauge ${i + 1} w`, 10, width * 2),
      h: num(g.h, `gauge ${i + 1} h`, 10, height * 2),
      options: (OPTIONS[g.type] ?? gaugeOptions)(g.options, i),
      ...(typeof g.group === 'string' && g.group.trim() ? { group: g.group.trim().slice(0, 40) } : {}),
    };
  });
  // theme: the plate its components sit on (public/kit.js); left out: the usual one.
  const theme = typeof l.theme === 'string' && Object.hasOwn(globalThis.CockpitKit.THEMES, l.theme) && l.theme !== 'graphite' ? { theme: l.theme } : {};
  return { id, name: String(l.name ?? id).slice(0, 80), width, height, ...theme, gauges };
}
