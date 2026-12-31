// People's own components (public/components.js, docs/components.md): instruments, switches and panels built from
// simple parts. Kept in %LOCALAPPDATA%\CockpitCast\components.json, their pictures in assets\. The defaults
// (defaults/components.json) are made with the same builder: a place to start, to change or to delete.
//
// A layout holds { type: 'component', options: { component: id, values: { field: value } } }. Screens get it with
// options.def, the component with its fields filled in, so they need to know nothing else (expand()). A glass display
// in a component becomes a glass item of the layout, over the component: screens show it like any other.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import '../public/kit.js';
import '../public/components.js';
import { LayoutStore, otherAircraft, valuesIn, withValues } from './layouts.mjs';
import { compile } from './values.mjs';
import { parseEvent } from './control.mjs';
import { makeLog } from './log.mjs';

const { resolve, gaugeIn, formulas, eventWith, cockpitOf, place: placeIn } = globalThis.CockpitComponents;
const KIT = globalThis.CockpitKit;
const log = makeLog('components');
const DEFAULTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'defaults', 'components.json');
const MAX_BYTES = 256 * 1024; // one component
const MAX_DRAWN = 1024 * 1024; // one component as screens get it, its fields filled in
const MAX_LAYOUT = 8 * MAX_DRAWN; // all of a layout
const MAX_DEPTH = 4;          // components inside components
const MAX_DISPLAYS = 32;      // glass displays in all components of a layout
export const MAX_ASSET = 4 * 1024 * 1024;
export const ASSET = /^[0-9a-f]{40}\.(png|jpg|webp)$/;

const FIELD_ID = /^[a-z][a-z0-9_]{0,31}$/;
const COLOR = /^(?:none|#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8}))$/;
// control: a control or variable of the aircraft (B:NAME, L:NAME), shown as [$field] and set as $field:1.
// display: the id of a glass display. layout: the id of a layout, for a button that shows it (CC:PAGE:$field, screens.mjs).
export const FIELD_KINDS = ['text', 'number', 'control', 'value', 'event', 'color', 'display', 'layout'];
const PARTS = ['group', 'kit', 'display', 'rect', 'ellipse', 'path', 'text', 'image', 'arc', 'scale', 'tape'];
const AREAS = ['press', 'choose', 'turn', 'slide'];
const BINDS = ['rotate', 'x', 'y', 'opacity', 'show', 'reveal', 'fill', 'stroke', 'color'];

const colorName = (v) => typeof v === 'string' && v[0] === '@' && Object.hasOwn(KIT.COLORS, v.slice(1));

// Each check returns the clean value, undefined to leave it out, or throws with a message for people.
const holdsField = (v) => typeof v === 'string' && /\$/.test(v);
const number = (lo, hi) => (v, where) => {
  if (v === undefined || v === null || v === '') return undefined;
  if (holdsField(v)) return v.slice(0, 60);
  const n = Number(v);
  if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(`${where} must be a number from ${lo} to ${hi}`);
  return n;
};
// What the editor calls them.
const CALLED = { x: 'position', y: 'position', w: 'width', h: 'height' };
const place = number(-10000, 10000), any = number(-1e9, 1e9);
const string = (max) => (v) => (v === undefined || v === null ? undefined : String(v).slice(0, max));
const flag = (v) => (v === undefined ? undefined : v === true);
const one = (...all) => (v) => (all.includes(v) ? v : undefined);
const color = (v, where) => {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string' || (!COLOR.test(v) && !colorName(v) && !holdsField(v))) throw new Error(`${where} must be a colour like #20c060`);
  return v.slice(0, 40);
};
const formula = (v, where) => {
  if (v === undefined || v === null || String(v).trim() === '') return undefined;
  const s = String(v).trim();
  if (s.length > 400) throw new Error(`${where} is longer than 400 characters`);
  return s;
};
const list = (max, what, item) => (v, where) => {
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v) || v.length > max) throw new Error(`${where}: at most ${max} ${what}`);
  return v.map((x, i) => item(x, `${where} ${i + 1}`));
};
const events = list(8, 'events', (e, where) => {
  const s = String(e ?? '').trim();
  if (!s || s.length > 160) throw new Error(`${where}: an event name is missing or too long`);
  return s;
});
const table = (out) => list(64, 'rows', (row, where) => {
  if (!Array.isArray(row) || row.length !== 2) throw new Error(`${where}: a row needs a value and a result`);
  return [any(row[0], where) ?? 0, out(row[1], where)];
});
const result = (v, where) => (typeof v === 'string' && (COLOR.test(v) || colorName(v)) ? v : any(v, where) ?? 0);

function clean(o, checks, where) {
  const out = {};
  for (const [k, check] of Object.entries(checks)) {
    const v = check(o?.[k], `${where}: ${CALLED[k] ?? k}`);
    if (v !== undefined) out[k] = v;
  }
  return out;
}
const bind = (b, where) => {
  if (!b || typeof b !== 'object') return undefined;
  const out = {};
  for (const k of BINDS) {
    const one = b[k] && clean(b[k], k === 'show' ? { v: formula } : { v: formula, map: table(result), step: flag }, `${where} ${k}`);
    if (one?.v) out[k] = one;
  }
  return Object.keys(out).length ? out : undefined;
};
const point = (p, where) => {
  if (!Array.isArray(p) || p.length !== 2) throw new Error(`${where}: a point needs two numbers`);
  return p.map((v) => place(v, where) ?? 0);
};
const BOX = { x: place, y: place, w: number(0, 10000), h: number(0, 10000), name: string(40) };
const SHAPE = { fill: color, stroke: color, line: number(0, 1000), shade: one('flat', 'soft', 'raised', 'sunken', 'round', 'dome', 'metal', 'tube', 'ridge', 'drum'), bevel: number(0, 100), shadow: number(0, 200), glow: number(0, 200) };
const NUMBERS = { names: table((v) => String(v ?? '').slice(0, 40)), factor: any, decimals: number(0, 6), pad: number(0, 12) };
const PART = {
  // A glass display of the cockpit. It cannot turn, fade or follow a value: screens show it over the component.
  display: { display: string(64), fit: one('contain', 'cover', 'fill') },
  rect: { ...SHAPE, radius: number(0, 5000) },
  ellipse: SHAPE,
  path: { ...SHAPE, points: list(200, 'points', point), closed: flag },
  text: { text: string(200), value: formula, ...NUMBERS, size: number(1, 2000), color, glow: number(0, 200), align: one('left', 'center', 'right'), bold: flag, font: one('sans', 'mono') },
  image: { asset: (v, where) => { if (v && !ASSET.test(v)) throw new Error(`${where}: not a picture of this library`); return v || undefined; }, fit: one('contain', 'fill') },
  arc: { from: any, to: any, min: any, max: any, start: any, end: any, line: number(0, 1000), color },
  scale: { from: any, to: any, min: any, max: any, major: any, minor: any, ...NUMBERS, size: number(1, 2000), color, line: number(0, 1000), mark: number(0, 5000), labels: one('inside', 'outside', 'none') },
  tape: { value: formula, span: any, min: any, max: any, major: any, minor: any, wrap: any, ...NUMBERS, size: number(1, 2000), color, line: number(0, 1000), side: one('start', 'end') },
};
// The settings of a ready-made part, as kit.js lists them.
const KIT_KINDS = { num: any, text: string(200), value: formula, color, check: flag, names: NUMBERS.names };
const KIT_CHECKS = Object.fromEntries(Object.entries(KIT.PARTS).map(([kit, { fields }]) => [kit, Object.fromEntries(fields.map(([k, , kind, extra]) => [k, kind === 'pick' ? one(...extra.map(([v]) => v)) : KIT_KINDS[kind]]))]));
const ALL_PARTS = { rotate: any, pivot: (v, where) => (v ? point(v, where) : undefined), opacity: number(0, 1), revealFrom: one('bottom', 'top', 'left', 'right'), bind };
const AREA = {
  press: { events, release: events, repeat: number(0, 10000) },
  choose: { value: formula, tap: one('nearest', 'next', 'updown'), cover: flag, positions: list(32, 'positions', (p, where) => clean(p, { value: (v, w) => any(v, w) ?? 0, x: place, y: place, events, name: string(40) }, where)) },
  turn: { inc: events, dec: events, incInner: events, decInner: events, push: events },
  slide: { value: formula, min: any, max: any, step: number(0, 1e9), events },
};

/// Its own plate, whatever the layout's (or that of the component around it).
const theme = one(...Object.keys(KIT.THEMES));

/// What a component and a group (a component inside it) have: size, fields, parts, touch areas.
function body(c, depth = 1) {
  if (depth > MAX_DEPTH) throw new Error(`a component inside a component: at most ${MAX_DEPTH} deep`);
  const size = (v, what) => { const n = number(10, 5000)(v, what); return typeof n === 'number' ? n : 100; };
  const ofType = (types, checks, common, what) => (p, at) => {
    const where = p?.name ? `${at} (${String(p.name).slice(0, 40)})` : at;
    if (!types.includes(p?.type)) throw new Error(`${where}: unknown ${what} "${p?.type}"`);
    if (p.type === 'group') return { type: 'group', x: 0, y: 0, w: 10, h: 10, ...clean(p, { ...BOX, theme }, where), ...otherAircraft(p), ...body(p, depth + 1) };
    const kit = p.type === 'kit' ? { kit: p.kit } : {};
    if (p.type === 'kit' && !Object.hasOwn(KIT_CHECKS, p.kit)) throw new Error(`${where}: unknown ready-made part "${p.kit}"`);
    const needs = p.type === 'path' ? { points: [] } : p.type === 'choose' ? { positions: [] } : {}; // the builder and the screens count on these
    return { type: p.type, ...kit, ...needs, x: 0, y: 0, w: 10, h: 10, ...clean(p, { ...BOX, ...(p.type === 'display' ? {} : common), ...(kit.kit ? KIT_CHECKS[kit.kit] : checks[p.type]) }, where) };
  };
  const out = {
    width: size(c.width, 'width'),
    height: size(c.height, 'height'),
    fields: list(24, 'fields', (f, where) => {
      if (!FIELD_ID.test(f?.id ?? '')) throw new Error(`${where}: a field's short name is a letter, then letters, digits or _`);
      const former = (Array.isArray(f.former) ? f.former : []).filter((n) => typeof n === 'string' && FIELD_ID.test(n)).slice(0, 8); // short names it had before (renames())
      return { id: f.id, name: String(f.name ?? f.id).slice(0, 60), kind: FIELD_KINDS.includes(f.kind) ? f.kind : 'text', value: String(f.value ?? '').slice(0, 400), ...(former.length ? { former } : {}) };
    })(c.fields ?? [], 'field'),
    parts: list(200, 'parts', ofType(PARTS, PART, ALL_PARTS, 'part'))(c.parts ?? [], 'part'),
    areas: list(100, 'touch areas', ofType(AREAS, AREA, {}, 'touch area'))(c.areas ?? [], 'touch area'),
  };
  if (new Set(out.fields.map((f) => f.id)).size !== out.fields.length) throw new Error('two fields have the same short name');
  return out;
}

/// A component checked and with nothing in it that is not known. Throws with a message for people.
export function validate(c) {
  if (!c || typeof c !== 'object') throw new Error('a component must be an object');
  const id = String(c.id ?? '').trim();
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id)) throw new Error('component id must be 1-64 characters: a-z, 0-9, - or _');
  const own = theme(c.theme);
  const out = { id, name: String(c.name ?? id).slice(0, 80), group: String(c.group ?? '').slice(0, 40), ...(own ? { theme: own } : {}), ...body(c) };
  if (JSON.stringify(out).length > MAX_BYTES) throw new Error('the component is too large');
  if (JSON.stringify(resolve(out)).length > MAX_DRAWN) throw new Error('the component is too large with its fields filled in');
  return out;
}

/// What is wrong in a component with its fields filled in: formulas and events that will not work, as [message].
export function problems(component, values = {}) {
  const def = resolve(component, values), out = [];
  for (const f of formulas(def)) {
    try { compile(f); } catch (e) { out.push(`"${f}": ${e.message}`); }
  }
  const lists = def.areas.flatMap((a) => [a.events, a.release, a.inc, a.dec, a.incInner, a.decInner, a.push, ...(a.positions ?? []).map((p) => p.events)]);
  for (const e of lists.flat()) if (e !== undefined && !parseEvent(eventWith(e, 1))) out.push(`"${e}" is not an event the sim can take`);
  return [...new Set(out)];
}

/// The pictures a component uses, also inside its groups.
const picturesOf = (c) => c.parts.flatMap((p) => (p.type === 'group' ? picturesOf(p) : p.asset ? [p.asset] : []));
/// Something in it depends on the layout it is on (a page button), or on the loaded aircraft.
const depends = (c, what) => what(c) || c.parts.some((p) => p.type === 'group' && depends(p, what));
const hasPage = (c) => c.fields.some((f) => f.kind === 'layout'), hasOthers = (c) => Array.isArray(c.also) && c.also.length > 0;
/// The same component, its page buttons with the layouts that page(id) gives.
const withPages = (c, page) => ({ ...c, fields: c.fields.map((f) => (f.kind === 'layout' ? { ...f, value: page(f.value) } : f)), parts: c.parts.map((p) => (p.type === 'group' ? withPages(p, page) : p)) });
// A page written out in an event, in a component or a button of a layout.
const PAGE_EVENT = /"CC:PAGE:([A-Za-z0-9_-]{1,64})"/g;
const pageEvents = (x) => [...JSON.stringify(x).matchAll(PAGE_EVENT)].map((m) => m[1]);
const withPageEvents = (x, page) => JSON.parse(JSON.stringify(x).replace(PAGE_EVENT, (_m, id) => `"CC:PAGE:${page(id)}"`));
/// The layouts that the page buttons in a component go to.
const pagesIn = (c, values = {}) => [...c.fields.flatMap((f) => (f.kind === 'layout' ? [values[f.id] ?? f.value] : [])), ...c.parts.flatMap((p) => (p.type === 'group' ? pagesIn(p) : []))].filter(Boolean);

/// Has all the lists the host and the builder count on, also in its groups. (A file changed by hand may not.)
const complete = (c) => [c.fields, c.parts, c.areas].every(Array.isArray) && c.parts.every((p) => (p.type === 'group' ? complete(p) : p.type !== 'path' || Array.isArray(p.points))) && c.areas.every((a) => a.type !== 'choose' || Array.isArray(a.positions));
/// One from the file: as it is, with what it lacks, or null.
const whole = (c) => { try { const checked = validate(c); return complete(c) ? c : checked; } catch { return null; } };

export class ComponentStore extends LayoutStore {
  constructor(dataDir) {
    super(dataDir, { file: 'components.json', key: 'components', what: 'component', defaults: DEFAULTS, first: [], validate, whole, comesBack: false }); // (a layout may count on what people made of it)
    this.assets = path.join(dataDir, 'assets');
    this.changedNames = new Map(); // since the start: 'component field' -> the short name it got
    this.drawn = new WeakMap(); // component -> { known: Map(field values, theme, ... -> { def, size }), as screens get it, page, others }
    this.setCockpit();
  }

  /// What is loaded in the sim (simValues.mjs: fitted): some controls have another name in another aircraft.
  setCockpit(fitted) {
    this.cockpit = cockpitOf(fitted);
    this.cockpits = (this.cockpits ?? 0) + 1;
  }

  get(id) {
    return this.list().find((c) => c.id === id) ?? null;
  }

  /// This component is about to take the place of the one here. told: { short name of a field: its new one }, from who
  /// changed it. Returns the component, its fields with the names they had before (former), and renamed: what layouts
  /// must change for it. An older copy that comes back (another window, "as it came") has the older names again.
  renames(c, told) {
    this.ready();
    const component = validate(c), was = new Map((this.get(component.id)?.fields ?? []).map((f) => [f.id, f])), now = new Set(component.fields.map((f) => f.id));
    const renamed = new Map(Object.entries(told ?? {}).filter(([a, b]) => FIELD_ID.test(a) && now.has(b) && a !== b));
    for (const [id, f] of was) {
      if (now.has(id) || renamed.has(id)) continue;
      // (Or two windows gave it other names, one after the other.)
      const back = f.former?.find((n) => now.has(n) && !was.has(n)) ?? f.former?.map((n) => renamed.get(n)).find(Boolean);
      if (back) renamed.set(id, back);
    }
    for (const f of component.fields) {
      const from = [...renamed].filter(([, b]) => b === f.id).map(([a]) => a), former = new Set([...from, ...[...from, f.id].flatMap((n) => was.get(n)?.former ?? [])].filter((n) => !now.has(n)));
      delete f.former;
      if (former.size) f.former = [...former].slice(0, 8);
    }
    for (const [a, b] of renamed) this.changedNames.set(`${component.id} ${a}`, b);
    for (const id of now) this.changedNames.delete(`${component.id} ${id}`); // it means this one again
    return { component, renamed: Object.fromEntries(renamed) };
  }

  /// A layout made while a field still had its former short name: with the name it has now.
  named(layout) {
    return { ...layout, gauges: layout.gauges.map((g) => {
      const fields = g.type === 'component' ? this.get(g.options.component)?.fields ?? [] : [], ids = new Set(fields.map((f) => f.id));
      const now = (k, values) => (ids.has(k) ? k : [fields.find((f) => f.former?.includes(k))?.id, this.changedNames.get(`${g.options.component} ${k}`)].find((n) => ids.has(n) && !Object.hasOwn(values, n)) ?? k);
      return fields.length ? { ...g, options: withValues(g.options, (values) => Object.fromEntries(Object.entries(values).map(([k, v]) => [now(k, values), v]))) } : g;
    }) };
  }

  /// Layouts as screens get them: each component item with the component itself, its fields filled in, and after it the
  /// glass displays in it (of: the item they belong to; layouts.mjs never keeps those); each gauge with its settings for the
  /// loaded aircraft.
  expand(layouts) {
    return layouts.map((as) => {
      if (!as.gauges.some((g) => g.type === 'component' || g.options?.also)) return as;
      const l = this.named(as); // (the layouts could not be written when a field got another name)
      let left = MAX_LAYOUT, more = MAX_DISPLAYS;
      return { ...l, gauges: l.gauges.flatMap((g) => {
        // (own: all its settings, for the editor.)
        if (g.type !== 'component') return g.options?.also ? { ...g, options: gaugeIn(g.options, this.cockpit.aircraft), own: g.options } : g;
        const { def, size, displays = [] } = this.drawnAs(g.options, l);
        left -= size;
        const item = { ...g, options: { ...g.options, def: left < 0 ? null : def } };
        if (!item.options.def) return item;
        const at = placeIn(def, g.w, g.h), r2 = (v) => Math.round(v * 100) / 100, shown = displays.slice(0, more);
        more -= shown.length;
        return [item, ...shown.map((d, i) => ({ id: `${g.id}/display${i + 1}`, type: 'glass', x: r2(g.x + at.x + d.x * at.k), y: r2(g.y + at.y + d.y * at.k), w: r2(d.w * at.k), h: r2(d.h * at.k), options: { display: d.display, fit: d.fit ?? 'contain' }, of: g.id }))];
      }) };
    });
  }

  /// A component on this layout, or def: null when there is none (or it cannot be made: one bad item must
  /// not take the layouts from every screen). While the file cannot be read there is none: the one that was delivered may
  /// work another control than the one people made of it.
  drawnAs({ component, values, ...use }, { theme, id: layout }) {
    const c = this.held ? null : this.get(component);
    if (!c) return { def: null, size: 0 };
    if (!this.drawn.has(c)) this.drawn.set(c, { known: new Map(), page: depends(c, hasPage), others: depends(c, hasOthers) });
    const { known, page, others } = this.drawn.get(c), aircraft = others || hasOthers(use), key = JSON.stringify([values, theme, page && layout, aircraft && [use, this.cockpits]]);
    let d = known.get(key);
    if (!d) {
      try {
        const { displays, ...def } = resolve(c, values, theme, use, { cockpit: this.cockpit, layout }), size = JSON.stringify(def).length;
        d = size > MAX_DRAWN ? { def: null, size: 0 } : { def, size, displays: displays?.filter((x) => x.display) };
      } catch (e) {
        d = { def: null, size: 0 };
      }
      if (!d.def) log.warn(`component "${c.name}" cannot be shown: too large with its fields filled in`);
      if (known.size > 300) known.clear();
      known.set(key, d);
    }
    return d;
  }

  // ---- pictures ----

  /// Keeps a picture (PNG, JPEG or WebP, told by its content) and returns its name.
  addAsset(data) {
    const name = this.assetName(data);
    fs.mkdirSync(this.assets, { recursive: true });
    const file = path.join(this.assets, name);
    if (fs.statSync(file, { throwIfNoEntry: false })?.size !== data.length) fs.writeFileSync(file, data); // (one cut short is written again)
    return name;
  }

  /// What a picture is called here, from its content. Throws when it is not one.
  assetName(data) {
    if (data.length > MAX_ASSET) throw new Error('the picture is larger than 4 MB');
    const type = data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? 'png'
      : data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff ? 'jpg'
      : data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP' ? 'webp' : null;
    if (!type) throw new Error('only PNG, JPEG and WebP pictures');
    return `${crypto.createHash('sha1').update(data).digest('hex')}.${type}`;
  }

  assetFile(name) {
    return ASSET.test(name) ? path.join(this.assets, name) : null;
  }

  // ---- files to give to other people ----

  /// These layouts, and those that the page buttons on them go to.
  withTheirPages(layouts, all) {
    const out = [...layouts];
    for (const l of out) {
      const pages = l.gauges.flatMap((g) => { const c = g.type === 'component' && this.get(g.options.component); return [...pageEvents([g, c || null]), ...(c ? valuesIn(g.options).flatMap((values) => pagesIn(c, { ...g.options.values, ...values })) : [])]; });
      for (const id of pages) { const next = !out.some((x) => x.id === id) && all.find((x) => x.id === id); if (next) out.push(next); }
    }
    return out;
  }

  /// Components and layouts with all they need: { cockpitcast: 1, components, layouts, assets: { name: base64 } }.
  exportFile({ components = [], layouts = [] }) {
    const ids = new Set([...components, ...layouts.flatMap((l) => l.gauges.filter((g) => g.type === 'component').map((g) => g.options.component))]);
    const all = [...ids].map((id) => this.get(id)).filter(Boolean), assets = {};
    for (const name of new Set(all.flatMap(picturesOf))) {
      try { assets[name] = fs.readFileSync(this.assetFile(name)).toString('base64'); } catch {}
    }
    return { cockpitcast: 1, components: all, layouts, assets };
  }

  /// Takes such a file in. What is here already stays as it is: a component or layout that has the same id but
  /// is not the same gets a new one, and another name. layouts: the LayoutStore. Returns { components, layouts } (ids), added:
  /// how many of them were not here, and missing: how many pictures the file does not have and this PC neither.
  importFile(file, layouts) {
    if (file?.cockpitcast !== 1) throw new Error('this is not a CockpitCast component or layout file');
    // All of it is checked before any of it is kept.
    const cs = (Array.isArray(file.components) ? file.components : []).map(validate);
    const ls = (Array.isArray(file.layouts) ? file.layouts : []).map((l) => layouts.validate(l));
    if (!cs.length && !ls.length) throw new Error('there is no component or layout in this file');
    this.ready(true);
    if (ls.length) layouts.ready(true);
    const before = [this.layouts, this.defaultsSeen];
    const images = new Set(cs.flatMap(picturesOf));
    const pictures = Object.entries(file.assets ?? {}).filter(([name]) => images.has(name)).map(([name, data]) => [name, Buffer.from(String(data), 'base64')]);
    for (const [name, data] of pictures) if (this.assetName(data) !== name) throw new Error('a picture in this file is damaged');
    for (const [, data] of pictures) this.addAsset(data);
    let added = 0;
    // As it is after the check: a layout that came with CockpitCast may be written in another order.
    const text = (store, o) => { try { return JSON.stringify(store.validate(o)); } catch { return ''; } };
    /// What they are called here: { put: the id of each, ids: its id in the file -> that, fresh: those that are not here yet }.
    const names = (store, list) => {
      const taken = new Set(), fresh = [], had = new Set(store.list().map((o) => o.name)), ids = new Map();
      const put = list.map((x) => {
        const same = store.list().find((o) => o.id === x.id);
        if (same && text(store, same) === JSON.stringify(x)) { ids.set(x.id, x.id); return x.id; }
        const id = store.freeId(x.id, taken);
        taken.add(id);
        let { name } = x;
        for (let n = 2; had.has(name); n++) name = `${x.name.slice(0, 74)} (${n})`;
        had.add(name);
        added++;
        ids.set(x.id, id);
        fresh.push({ ...x, id, name });
        return id;
      });
      return { put, ids, fresh };
    };
    const component = names(this, cs), use = (l) => ({ ...l, gauges: l.gauges.map((g) => (component.ids.has(g.options?.component) ? { ...g, options: { ...g.options, component: component.ids.get(g.options.component) } } : g)) });
    const layout = names(layouts, ls.map(use)), page = (id) => layout.ids.get(id) ?? id;
    // Page buttons go to the layouts of this file, whatever they are called here. (Which fields hold one, the component says.)
    const kinds = new Map(cs.map((c, i) => [component.put[i], new Set(c.fields.filter((f) => f.kind === 'layout').map((f) => f.id))]));
    const goes = (g) => { const own = kinds.get(g.options?.component); return own?.size ? { ...g, options: withValues(g.options, (values) => Object.fromEntries(Object.entries(values).map(([k, v]) => [k, own.has(k) ? page(v) : v]))) } : g; };
    // Then each store is written and told once.
    this.saveAll(component.fresh.map((c) => withPageEvents(withPages(c, page), page)));
    try { layouts.saveAll(layout.fresh.map((l) => withPageEvents({ ...l, gauges: l.gauges.map(goes) }, page))); } catch (e) {
      if (this.layouts !== before[0]) try { this.persist(...before); } catch (x) { log.warn(`the components of a file whose layouts could not be saved stay here: ${x.message}`); }
      throw e;
    }
    return { components: component.put, layouts: layout.put, added, missing: [...images].filter((n) => !fs.existsSync(path.join(this.assets, n))).length };
  }
}
