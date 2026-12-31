// Components: instruments, switches and panels people build themselves from simple parts (docs/components.md).
// This file fills in a component's fields, draws it on a canvas and does the sums of its touch areas; for
// screens in the browser and the editor, and the host fills in fields with it (src/components.mjs).
// KEEP IN SYNC with the display app: client/lib/components.dart. test/component-cases.json holds sums both
// must get right (both test suites read it).
//
// The host sends screens components already filled in: only the simple parts below, with plain colours. Ready-made
// parts and colour names (kit.js) are turned into those by resolve(). The glass displays in it ({ type: 'display', x, y,
// w, h, display: its id, fit }) come apart from its parts, as displays: the host makes glass items of the layout of them.
//
// Component: { id, name, group, width, height, fields: [{ id, name, kind, value }], parts: [...], areas: [...] }
// Strings may hold $field, replaced by the value given where the component is placed. A part of type 'group' is a
// component inside this one: { type: 'group', x, y, w, h, and width, height, fields, parts, areas like a component },
// its fields with the values it has here. The host's copy keeps it whole, so that it can still be changed. A part's bind:
// { rotate, x, y, opacity, show, reveal, fill, stroke, color: { v: a formula (src/values.mjs), map?: [[in, out], ...], step? } }.
//
// also, of a group and of a component on a layout: what its fields are in other aircraft, where the same switch has another
// name: [{ values: { field: value }, for?: [aircraft] }]. for, beside also: the aircraft its own values are for.
// where: what is around it now, { cockpit?: cockpitOf(), layout?: the id of the layout it is on }.
'use strict';
{
  const DEG = Math.PI / 180;
  const INSIDE = ['width', 'height', 'fields', 'parts', 'areas', 'also', 'for'];
  const NUMBERS = new Set(['x', 'y', 'w', 'h', 'width', 'height', 'rotate', 'opacity', 'line', 'radius', 'shadow', 'glow', 'size', 'from', 'to', 'min', 'max', 'start', 'end',
    'major', 'minor', 'mark', 'bevel', 'low', 'green_from', 'green_to', 'amber_from', 'amber_to', 'red_from', 'red_to', 'factor', 'decimals', 'pad', 'span', 'wrap', 'step', 'repeat', 'value#']);
  const num = (v, fb = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fb);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const near = (a, b) => Math.abs(a - b) < 1e-6;

  // ---- fields ----
  // At most this long once they are filled in: a formula can be no longer, and a field used many times does not
  // make a small component a huge one.
  const MAX_FILLED = 1000;
  const FIELD = /\$(?:\{([a-z][a-z0-9_]*)\}|([a-z][a-z0-9_]*))/gi;
  const cut = (s) => (s.length > MAX_FILLED ? s.slice(0, MAX_FILLED) : s);
  const fillText = (s, values) => cut(s.replace(FIELD, (all, a, b) => (Object.hasOwn(values, a ?? b) ? String(values[a ?? b]) : all)));
  // In a formula a field is one value: $v * 2 with 1 + 2 in it is (1 + 2) * 2. Not in the middle of a name ([B:$control]).
  const fillFormula = (s, values) => cut(s.replace(FIELD, (all, a, b, at) => {
    if (!Object.hasOwn(values, a ?? b)) return all;
    const v = String(values[a ?? b]), whole = s.trim() === all, before = s.slice(0, at);
    return whole || before.lastIndexOf('[') > before.lastIndexOf(']') || /^(?:[\w.:]*|\[[^\]]*\]|\{\w+\})$/.test(v.trim()) ? v : `(${v})`;
  }));

  /// The value of each field: given ({ field: value }), else its own. It may use the fields before it: "lit when" can
  /// be [$control] > 0. outside: the fields of the component a group is in. What the group says of itself goes first.
  /// A field that holds a layout (page) has a second value, 1 on that layout and 0 on others ($page_here): the button of
  /// the page that is shown is lit.
  function valuesOf(component, given = {}, outside = {}, where = null) {
    const values = {}, own = (f) => (typeof given?.[f.id] === 'string' || typeof given?.[f.id] === 'number' ? given[f.id] : f.value ?? '');
    for (const f of component.fields ?? []) {
      values[f.id] = (f.kind === 'value' ? fillFormula : fillText)(String(own(f)), { ...outside, ...values });
      if (f.kind === 'layout') values[`${f.id}_here`] = values[f.id] && values[f.id] === where?.layout ? '1' : '0';
    }
    return values;
  }

  /// What is loaded in the sim, for where: controls: the names of its controls (B:); all: no more of them will come.
  const cockpitOf = ({ aircraft = null, controls = [], all = false } = {}) => { const names = new Set(controls); return { aircraft, has: (name) => names.has(name) || (all ? false : null) }; };
  // The controls (B:) that a field names. (Whether an aircraft has an L: variable, the sim does not say.)
  const CONTROLS = { control: /^\s*B:(.+?)\s*$/gi, value: /\[\s*B:([^\]]+?)\s*\]/gi, event: /^\s*B:(.+):[^:]+$/gi };
  const controlsIn = (component, values) => (component.fields ?? []).flatMap((f) => (CONTROLS[f.kind] ? [...values[f.id].matchAll(CONTROLS[f.kind])].map((m) => m[1]) : []));
  /// Which values count in the loaded aircraft: 0: its own (given), i: those of also[i - 1]. use: { also, for }.
  function chosen(component, given, use, outside, where) {
    if (!Array.isArray(use?.also) || !use.also.length) return 0;
    const list = [use, ...use.also].map((a, i) => ({ i, named: Array.isArray(a?.for) ? a.for : [], values: i ? a?.values : {} })), { aircraft = null, has = () => null } = where?.cockpit ?? {};
    const its = aircraft === null ? null : list.find((a) => a.named.includes(aircraft));
    if (its) return its.i;
    // In an aircraft nobody named: the first whose controls it has; else the first that may work there.
    for (const a of list) a.had = controlsIn(component, valuesOf(component, { ...given, ...a.values }, outside)).map((name) => has(name));
    return (list.find((a) => a.had.length && a.had.every((h) => h === true)) ?? list.find((a) => !a.named.length && !a.had.includes(false)) ?? list[0]).i;
  }
  /// given, with what is different in the loaded aircraft.
  function inAircraft(component, given, use, outside, where) {
    const i = chosen(component, given, use, outside, where);
    return i ? { ...given, ...use.also[i - 1].values } : given ?? {};
  }
  /// A gauge on a layout (a dial, the airspeed, ...) can have other settings in other aircraft: options.also: [{ options, for }].
  /// Which ones count in this aircraft: 0: its own, i: those in also[i - 1]. (also of a component is something else: chosen().)
  const gaugeSet = (g, aircraft) => (g.type === 'component' ? 0 : (g.options?.also ?? []).findIndex((a) => a.for.includes(aircraft)) + 1);
  /// The options of an item in this aircraft.
  function gaugeIn(g, aircraft) {
    if (g.type === 'component' || !g.options?.also) return g.options;
    const { also, ...own } = g.options, i = gaugeSet(g, aircraft);
    return i ? also[i - 1].options : own;
  }
  /// The component with its fields filled in.
  function fill(component, given = {}, outside = {}, where = null) {
    const values = valuesOf(component, given, outside, where);
    const toNumber = (v) => (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : v);
    const walk = (v, key, inside) => {
      if (typeof v === 'string') {
        const s = (key === 'v' || (key === 'value' && inside !== 'positions') ? fillFormula : fillText)(v, values);
        return NUMBERS.has(key) || (key === 'value' && inside === 'positions') ? num(toNumber(s)) : s;
      }
      if (Array.isArray(v)) {
        // Tables of a value and what it gives: numbers where they are numbers.
        if (key === 'map' || key === 'names') return v.map((row) => [num(toNumber(walk(row[0]))), key === 'map' ? toNumber(walk(row[1])) : String(walk(row[1]))]);
        return v.map((x) => walk(x, null, key));
      }
      if (v?.type === 'group') return { type: 'group', ...Object.fromEntries(Object.entries(v).filter(([k]) => !INSIDE.includes(k)).map(([k, x]) => [k, walk(x, k)])), ...fill(v, inAircraft(v, {}, v, values, where), values, where) };
      if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k, inside)]));
      return v;
    };
    return { width: num(component.width, 100), height: num(component.height, 100), parts: walk(component.parts ?? []), areas: walk(component.areas ?? []) };
  }

  // A group as large as it is here: everything in it that is a length or a place, times k and moved by (dx, dy).
  const LENGTHS = ['w', 'h', 'radius', 'line', 'size', 'shadow', 'glow', 'bevel', 'mark'];
  // (What a part without them is drawn with, below.)
  const USUAL = { rect: { line: 2 }, ellipse: { line: 2 }, path: { line: 2 }, text: { size: 20 }, arc: { line: 10 }, scale: { size: 14, line: 3 }, tape: { size: 16, line: 2 } };
  function resized(p, { k, x: dx, y: dy }) {
    const q = near(k, 1) ? { ...p } : { ...USUAL[p.type], ...p };
    for (const n of LENGTHS) if (typeof q[n] === 'number') q[n] *= k;
    if (typeof q.x === 'number') q.x = q.x * k + dx;
    if (typeof q.y === 'number') q.y = q.y * k + dy;
    if (Array.isArray(q.pivot)) q.pivot = [q.pivot[0] * k + dx, q.pivot[1] * k + dy];
    if (q.positions) q.positions = q.positions.map((o) => ({ ...o, ...(typeof o.x === 'number' ? { x: o.x * k + dx } : {}), ...(typeof o.y === 'number' ? { y: o.y * k + dy } : {}) }));
    if (q.bind && !near(k, 1)) {
      q.bind = { ...q.bind };
      for (const n of ['x', 'y']) if (q.bind[n]?.v) q.bind[n] = q.bind[n].map?.length ? { ...q.bind[n], map: q.bind[n].map.map(([v, o]) => [v, num(o) * k]) } : { v: `(${q.bind[n].v}) * ${k}` };
    }
    return q;
  }
  /// Where what is in a group lies in the component around it: { k, x, y }.
  const inGroup = (g) => { const at = place(g, g.w, g.h); return { k: at.k, x: g.x + at.x, y: g.y + at.y }; };
  /// The touch areas of a filled-in component, those of its groups first (its own ones lie over them).
  const areasOf = (def) => [...def.parts.filter((p) => p.type === 'group').flatMap((g) => areasOf(g).map((a) => resized(a, inGroup(g)))), ...def.areas];

  /// A ready-made part (kit.js) or a group as simple parts; a simple one as it is. What the part follows, its parts follow.
  function simple(p) {
    if (p.type === 'group') return p.parts.flatMap(simple).map((q) => resized(p.theme ? colored(q, p.theme) : q, inGroup(p)));
    if (p.type !== 'kit') return [p];
    const pivot = pivotOf(p), { rotate, x, y, opacity, show, ...looks } = p.bind ?? {}, moves = { rotate, x, y };
    return (globalThis.CockpitKit?.PARTS[p.kit]?.make(p) ?? []).map(({ main, still, ...c }) => {
      const bind = { ...(still ? {} : moves), opacity, ...c.bind, ...(main ? looks : {}) };
      if (show?.v) bind.show = c.bind?.show ? { v: `(${show.v}) && (${c.bind.show.v})` } : show;
      for (const k of Object.keys(bind)) if (!bind[k]) delete bind[k];
      // A text takes "fill" from outside as its colour, a shape "color" as its fill.
      if (main && looks.color && c.fill !== undefined && !looks.fill) bind.fill = looks.color;
      const out = { ...c, opacity: num(c.opacity, 1) * num(p.opacity, 1) };
      if (out.opacity === 1) delete out.opacity;
      if (!still && (p.rotate || rotate?.v)) { out.pivot ??= pivot; if (p.rotate) out.rotate = p.rotate; }
      if (Object.keys(bind).length) out.bind = bind; else delete out.bind;
      return out;
    });
  }
  const COLORED = ['fill', 'stroke', 'color'];
  // Screens know only colours like #20c060; what is none of these (a field may hold anything) is not drawn.
  const inColor = (c, theme) => { const s = globalThis.CockpitKit?.color(c, theme) ?? c; return /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(s) ? s : 'none'; };
  /// A simple part with plain colours.
  function colored(p, theme) {
    const q = { ...p };
    for (const k of COLORED) if (typeof q[k] === 'string') q[k] = inColor(q[k], theme);
    if (!q.bind) return q;
    q.bind = { ...q.bind };
    for (const k of COLORED) if (q.bind[k]?.map) q.bind[k] = { ...q.bind[k], map: q.bind[k].map.map(([v, c]) => [v, inColor(c, theme)]) };
    // Always 0 or 1 (the light of a page button): that colour, and nothing to ask the sim for.
    for (const k of COLORED) if (/^[01]$/.test(q.bind[k]?.v) && q.bind[k].map?.length) { q[k] = mapValue(q.bind[k].map, +q.bind[k].v); delete q.bind[k]; }
    if (!Object.keys(q.bind).length) delete q.bind;
    return q;
  }
  // Only what lies on the component can be touched: the display app takes no finger beside it. A display is kept on it too.
  function onIt(def, a) {
    const x = Math.max(0, a.x), y = Math.max(0, a.y);
    return { ...a, x, y, w: Math.min(def.width, a.x + a.w) - x, h: Math.min(def.height, a.y + a.h) - y };
  }
  /// A filled-in component as it is drawn: only simple parts and plain colours. theme: kit.js.
  function plain(def, theme) {
    const all = def.parts.flatMap(simple), displays = all.filter((p) => p.type === 'display').map((p) => onIt(def, p)).filter((p) => p.w > 0 && p.h > 0);
    const parts = all.filter((p) => p.type !== 'display').map((p) => colored(p, theme));
    return { ...def, parts: JSON.parse(JSON.stringify(parts)), areas: areasOf(def).map((a) => onIt(def, a)).filter((a) => a.w > 0 && a.h > 0), ...(displays.length ? { displays } : {}) };
  }
  /// Both: the component as screens get it.
  /// theme: the layout's plate; a component can have its own instead. use: { also, for }, as the layout has them.
  const resolve = (component, given, theme, use = null, where = null) => plain(fill(component, inAircraft(component, given, use, {}, where), {}, where), component.theme ?? theme);

  /// Two of the same instrument have two displays, "...-1" and "...-2": the keys of a frame go with the display chosen for
  /// it. What two fields of it become then, if it has them: unit (a number), which one its keys name, and keys (a text), how
  /// those start ("AS430", for the second "AS430_2").
  function unitOf(fields, display) {
    const n = /-(\d)$/.exec(display ?? '')?.[1] ?? '1', out = {};
    for (const f of fields) {
      if (f.id === 'unit' && f.kind === 'number') out.unit = n;
      if (f.id === 'keys' && f.kind === 'text') out.keys = String(f.value).replace(/_\d$/, '') + (n === '1' ? '' : `_${n}`);
    }
    return out;
  }

  /// The group at place i of a component as its parts and touch areas, each where it is now, for one's own design. The
  /// group's settings become what they are now; one that is a setting of the component around it stays that ("${unit}").
  function apart(component, i) {
    const now = fill(component).parts[i], kept = fill({ ...component, fields: (component.fields ?? []).map((f) => ({ ...f, value: `\${${f.id}}` })) }).parts[i];
    // (Not in a group inside it: that one sees the settings around it only through its own, which are filled in here.)
    const both = (a, b) => {
      if (typeof a === 'string') return typeof b === 'string' ? b : a;
      if (Array.isArray(a)) return a.map((x, n) => both(x, b?.[n]));
      return a && typeof a === 'object' && a.type !== 'group' ? Object.fromEntries(Object.entries(a).map(([k, x]) => [k, both(x, b?.[k])])) : a;
    };
    const own = (k) => now[k].map((q, n) => resized(both(q, kept[k][n]), inGroup(now)));
    return { parts: own('parts'), areas: own('areas') };
  }

  /// Every formula a filled-in component needs from the host.
  function formulas(def) {
    const out = new Set();
    for (const p of def?.parts ?? []) {
      if (p.value) out.add(p.value);
      for (const b of Object.values(p.bind ?? {})) if (b?.v) out.add(b.v);
    }
    for (const a of def?.areas ?? []) if (a.value) out.add(a.value);
    return [...out];
  }

  // ---- values ----
  /// A value through a table [[in, out], ...]: a straight line between two rows, the end rows beyond them. With
  /// step (and always for colours and words): the last row at or below the value.
  function mapValue(map, v, step = false) {
    if (!map?.length) return v;
    // (Nearly always sorted already, and read at every look at the screen.)
    const rows = map.every((r, i) => !i || r[0] - map[i - 1][0] >= 0) ? map : [...map].sort((a, b) => a[0] - b[0]);
    let i = rows.length - 1;
    while (i > 0 && rows[i][0] > v + 1e-6) i--;
    const [x0, y0] = rows[i], next = rows[i + 1];
    if (step || !next || v <= x0 || typeof y0 !== 'number' || typeof next[1] !== 'number' || next[0] === x0) return y0;
    return y0 + ((v - x0) / (next[0] - x0)) * (next[1] - y0);
  }
  const bound = (p, prop, V, fb) => {
    const b = p.bind?.[prop];
    return b?.v ? mapValue(b.map, V.get(b.v, 0), !!b.step) : fb;
  };
  /// What a part shows of a value: look(V). redraw() keeps these to see whether the part would look different now. A
  /// number that is no more than slack away does not: values of the sim are never quite still. (What is seen counts,
  /// not the value: the last bit of a flap's way can be the step that turns its light on. As in the app.)
  const shows = (V, look, slack = 0) => (V.shows ? V.shows(look, slack) : look(V));
  const boundNumber = (p, prop, V, fb, slack = 0.01) => (p.bind?.[prop]?.v ? shows(V, (now) => num(bound(p, prop, now, fb), fb), slack) : num(fb));
  const boundColor = (p, prop, V, fb) => { const own = p[prop] ?? fb; return p.bind?.[prop]?.v ? shows(V, (now) => { const c = bound(p, prop, now, own); return typeof c === 'string' ? c : own; }) : own; };

  /// A number as people read it: factor, decimals, leading zeros; or the word for it (names).
  function format(v, { names, factor = 1, decimals = 0, pad = 0 } = {}) {
    if (names?.length) return String(mapValue(names, v, true));
    let s = Math.abs(v * factor).toFixed(clamp(Math.round(decimals), 0, 6));
    const negative = v * factor < 0 && Number(s) !== 0;
    if (pad > 0) { const [whole, rest] = s.split('.'); s = whole.padStart(clamp(pad, 0, 12), '0') + (rest === undefined ? '' : `.${rest}`); }
    return (negative ? '-' : '') + s;
  }

  // ---- drawing ----
  const angle = (deg) => (deg - 90) * DEG; // 0 is up, clockwise
  function box(c, x, y, w, h, r) {
    r = clamp(r, 0, Math.min(Math.abs(w), Math.abs(h)) / 2);
    c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }
  function outline(c, p) {
    const { x, y, w, h } = p;
    if (p.type === 'ellipse') { c.beginPath(); c.ellipse(x + w / 2, y + h / 2, Math.abs(w / 2), Math.abs(h / 2), 0, 0, Math.PI * 2); return; }
    if (p.type === 'path') {
      c.beginPath();
      (p.points ?? []).forEach(([px, py], i) => (i ? c.lineTo(x + px * w, y + py * h) : c.moveTo(x + px * w, y + py * h)));
      if (p.closed !== false) c.closePath();
      return;
    }
    box(c, x, y, w, h, num(p.radius));
  }
  // Light and shade over a shape's own colour; the light comes from above. Each kind: how it runs over the shape
  // ('down', 'across' its short side, 'along' its long side, 'around', or a circle [middle x, middle y, radius] in
  // shares of the box) and its stops: [where, how much], lighter above 0, darker below.
  const SHADES = {
    soft: [['down', [[0, 0.09], [0.5, 0], [1, -0.22]]]],                                               // a plate
    raised: [['down', [[0, 0.24], [0.1, 0.13], [0.55, 0], [1, -0.3]]]],                                // a key
    sunken: [['down', [[0, -0.6], [0.16, -0.24], [0.6, 0], [1, 0.06]]]],                                // a hole or window
    round: [[[0.36, 0.24, 0.78], [[0, 0.4], [0.35, 0.12], [0.62, 0], [1, -0.5]]]],                     // a knob
    dome: [[[0.5, 0.5, 0.5], [[0, 0.16], [0.6, 0], [1, -0.42]]], [[0.5, 0.24, 0.27], [[0, 0.5], [1, 0]]]], // the glass of a lamp
    metal: [['around', [[0, 0.3], [0.12, -0.08], [0.25, -0.34], [0.38, 0.1], [0.5, 0.2], [0.62, -0.08], [0.75, -0.34], [0.88, 0.1], [1, 0.3]]]], // turned metal
    tube: [['across', [[0, -0.45], [0.18, -0.05], [0.38, 0.4], [0.58, 0.05], [1, -0.5]]]],              // a lever
    ridge: [['across', [[0, -0.42], [0.3, -0.03], [0.5, 0.26], [0.7, -0.03], [1, -0.42]]]],             // the same from any side: what turns
    drum: [['along', [[0, -0.8], [0.3, 0], [0.7, 0], [1, -0.8]]]],                                      // a strip going around a drum
  };
  const tint = (v) => (v > 0 ? `rgba(255,255,255,${v})` : `rgba(0,0,0,${-v})`);
  // Light turns into dark through nothing: where it does, white that cannot be seen becomes black that cannot be
  // seen (between white and black a gradient would go through a grey that is there).
  const WHITE = 'rgba(255,255,255,0)', BLACK = 'rgba(0,0,0,0)';
  function stops(g, list) {
    list.forEach(([at, v], i) => {
      const [at0, v0] = list[i - 1] ?? [at, 0], next = list[i + 1]?.[1] ?? 0;
      if (v) {
        if (v0 * v < 0) { const z = at0 + ((at - at0) * v0) / (v0 - v); g.addColorStop(z, v0 > 0 ? WHITE : BLACK); g.addColorStop(z + 0.001, v > 0 ? WHITE : BLACK); }
        return g.addColorStop(at, tint(v));
      }
      if (v0) g.addColorStop(at, v0 > 0 ? WHITE : BLACK);
      if (next) g.addColorStop(at + (v0 ? 0.001 : 0), next > 0 ? WHITE : BLACK);
    });
    return g;
  }
  function gradient(c, how, { x, y, w, h }) {
    if (Array.isArray(how)) { const cx = x + w * how[0], cy = y + h * how[1]; return c.createRadialGradient(cx, cy, 0, cx, cy, Math.max(Math.abs(w), Math.abs(h)) * how[2]); }
    if (how === 'around') return c.createConicGradient ? c.createConicGradient(-Math.PI / 2, x + w / 2, y + h / 2) : c.createLinearGradient(x, y, x + w, y + h);
    const down = how === 'down' || (how === 'across' ? w > h : w <= h);
    return down ? c.createLinearGradient(0, y, 0, y + h) : c.createLinearGradient(x, 0, x + w, 0);
  }
  function shade(c, p) {
    for (const [how, list] of SHADES[p.shade] ?? []) {
      c.fillStyle = stops(gradient(c, how, p), list);
      c.fill();
    }
  }
  // The edge of a shape in the light: bright above and dark below; of a hole the other way round. Inside the outline.
  function bevel(c, p) {
    const g = stops(c.createLinearGradient(0, p.y, 0, p.y + p.h), p.shade === 'sunken' ? [[0, -0.55], [0.5, -0.1], [1, 0.26]] : [[0, 0.42], [0.45, 0.05], [1, -0.45]]);
    c.save();
    c.clip();
    Object.assign(c, { strokeStyle: g, lineWidth: num(p.bevel) * 2, lineJoin: 'round' });
    c.stroke();
    c.restore();
  }
  function shape(c, p, V, px) {
    const fill = boundColor(p, 'fill', V, 'none'), stroke = boundColor(p, 'stroke', V, 'none'), line = num(p.line, 2);
    if (fill !== 'none') {
      const glow = num(p.glow), shadow = num(p.shadow);
      outline(c, p);
      c.save();
      if (glow > 0 || shadow > 0) {
        // Shadows fall down on the screen, however far the part is turned.
        Object.assign(c, glow > 0 ? { shadowColor: fill, shadowBlur: glow * px } : { shadowColor: 'rgba(0,0,0,0.6)', shadowBlur: shadow * px, shadowOffsetY: shadow * 0.45 * px });
      }
      c.fillStyle = fill;
      c.fill();
      c.restore();
      shade(c, p);
      if (num(p.bevel) > 0) bevel(c, p);
    }
    if (stroke !== 'none' && line > 0) {
      outline(c, p);
      Object.assign(c, { strokeStyle: stroke, lineWidth: line, lineJoin: 'round', lineCap: 'round' });
      c.stroke();
    }
  }
  const FONTS = { mono: 'Consolas, "Roboto Mono", monospace', sans: '"Segoe UI", Roboto, system-ui, sans-serif' };
  // Words centred on a point, in one line, never wider than max.
  function words(c, s, x, y, size, color, { align = 'center', weight = 600, font = 'sans', max = Infinity } = {}) {
    c.font = `${weight} ${size}px ${FONTS[font] ?? FONTS.sans}`;
    c.fillStyle = color; c.textAlign = align; c.textBaseline = 'middle';
    const w = c.measureText(s).width, k = w > max ? max / w : 1;
    c.save(); c.translate(x, y); c.scale(k, k); c.fillText(s, 0, size * 0.04); c.restore();
  }
  function text(c, p, V, px) {
    let s = p.text ?? '';
    if (p.value) { const own = s || '{}'; s = shows(V, (now) => own.replace('{}', () => format(now.get(p.value, 0), p))); }
    const size = num(p.size, 20), align = ['left', 'right'].includes(p.align) ? p.align : 'center', lines = s.split('\n');
    const x = align === 'left' ? p.x : align === 'right' ? p.x + p.w : p.x + p.w / 2;
    const color = boundColor(p, 'color', V, '#ffffff');
    if (color === 'none') return;
    if (num(p.glow) > 0) Object.assign(c, { shadowColor: color, shadowBlur: num(p.glow) * px });
    lines.forEach((l, i) => words(c, l, x, p.y + p.h / 2 + (i - (lines.length - 1) / 2) * size * 1.15, size, color, { align, weight: p.bold === false ? 400 : 700, font: p.font, max: p.w }));
  }
  // Part of a circle, from one angle to another. With start and end: only between those two values, when the whole
  // stands for min to max (the green band of a gauge).
  function arc(c, p, V) {
    const line = num(p.line, 10), r = Math.min(p.w, p.h) / 2 - line / 2, min = num(p.min), max = num(p.max, 100);
    const at = (v) => num(p.from, -120) + (near(max, min) ? 0 : clamp((v - min) / (max - min), 0, 1)) * (num(p.to, 120) - num(p.from, -120));
    const from = at(num(p.start, min)), to = at(num(p.end, max));
    const end = from + (to - from) * clamp(boundNumber(p, 'reveal', V, 1, 0.0005), 0, 1);
    const color = boundColor(p, 'color', V, '#ffffff');
    if (r <= 0 || near(end, from) || color === 'none') return;
    Object.assign(c, { strokeStyle: color, lineWidth: line, lineCap: 'butt' });
    c.beginPath(); c.arc(p.x + p.w / 2, p.y + p.h / 2, r, angle(from), angle(end), end < from); c.stroke();
  }
  // Marks and numbers around a circle. major and minor: a mark each so much; at most 400. mark: how long.
  function scale(c, p, V) {
    const cx = p.x + p.w / 2, cy = p.y + p.h / 2, size = num(p.size, 14), outside = p.labels === 'outside', R = Math.min(p.w, p.h) / 2 - (outside ? size * 1.4 : 0);
    const min = num(p.min), max = num(p.max, 100), from = num(p.from, -120), to = num(p.to, 120), color = boundColor(p, 'color', V, '#ffffff'), line = num(p.line, 3), long = num(p.mark, R * 0.15);
    if (R <= 0 || near(max, min) || color === 'none') return;
    const at = (v) => angle(from + ((v - min) / (max - min)) * (to - from));
    const mark = (v, len, w) => {
      const a = at(v);
      Object.assign(c, { strokeStyle: color, lineWidth: w, lineCap: 'butt' });
      c.beginPath(); c.moveTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); c.lineTo(cx + Math.cos(a) * (R - len), cy + Math.sin(a) * (R - len)); c.stroke();
    };
    const each = (step, f) => { const n = Math.floor(Math.abs(max - min) / step + 1e-6); if (step > 0 && n <= 400) for (let i = 0; i <= n; i++) f(min + Math.sign(max - min) * i * step); };
    each(num(p.minor), (v) => mark(v, long * 0.55, line * 0.6));
    each(num(p.major, (max - min) / 5), (v) => {
      mark(v, long, line);
      if (p.labels === 'none') return;
      const a = at(v), r = outside ? R + size * 0.8 : R - long - size * 0.8;
      words(c, format(v, p), cx + Math.cos(a) * r, cy + Math.sin(a) * r, size, color);
    });
  }
  // A strip of numbers that moves behind a window: the value is at the middle. Taller than wide: up and down.
  function tape(c, p, V) {
    const upright = p.h >= p.w, len = upright ? p.h : p.w, span = num(p.span, 100), v = shows(V, (now) => now.get(p.value, 0), span * 0.0002), per = len / span, size = num(p.size, 16);
    const major = num(p.major, 20), minor = num(p.minor, major) || major, color = boundColor(p, 'color', V, '#ffffff'), line = num(p.line, 2), end = p.side === 'end', wrap = num(p.wrap);
    // (Beyond a thousand million marks a number has no room for one more: it would never end.)
    if (color === 'none' || !(span > 0) || !(minor > 0) || span / minor > 400 || !(Math.abs(v / minor) < 1e9)) return;
    c.save();
    c.beginPath(); c.rect(p.x, p.y, p.w, p.h); c.clip();
    const cross = upright ? p.w : p.h, start = upright ? p.x : p.y, edge = end ? start + cross : start, into = end ? -1 : 1;
    for (let i = Math.floor((v - span / 2) / minor) - 1; i <= Math.ceil((v + span / 2) / minor) + 1; i++) {
      const at = i * minor;
      if (p.min !== undefined && at < p.min - 1e-6) continue;
      if (p.max !== undefined && at > p.max + 1e-6) continue;
      const big = near(at / major, Math.round(at / major)), l = cross * (big ? 0.25 : 0.14), pos = upright ? p.y + p.h / 2 - (at - v) * per : p.x + p.w / 2 + (at - v) * per;
      Object.assign(c, { strokeStyle: color, lineWidth: line, lineCap: 'butt' });
      c.beginPath();
      if (upright) { c.moveTo(edge, pos); c.lineTo(edge + into * l, pos); } else { c.moveTo(pos, edge); c.lineTo(pos, edge + into * l); }
      c.stroke();
      if (!big) continue;
      const label = format(wrap > 0 ? ((at % wrap) + wrap) % wrap : at, p), mid = edge + into * cross * 0.62;
      if (upright) words(c, label, mid, pos, size, color, { max: cross * 0.66 }); else words(c, label, pos, mid, size, color);
    }
    c.restore();
  }
  function image(c, p, picture) {
    const img = picture?.(p.asset);
    const iw = img?.naturalWidth || img?.width, ih = img?.naturalHeight || img?.height;
    if (!iw || !ih) return;
    if (p.fit === 'fill') return c.drawImage(img, p.x, p.y, p.w, p.h);
    const k = Math.min(p.w / iw, p.h / ih);
    c.drawImage(img, p.x + (p.w - iw * k) / 2, p.y + (p.h - ih * k) / 2, iw * k, ih * k);
  }

  function drawPart(c, p, V, px, picture) {
    if (p.bind?.show?.v && !shows(V, (now) => !!num(bound(p, 'show', now, 1), 1))) return;
    const opacity = clamp(num(p.opacity, 1) * boundNumber(p, 'opacity', V, 1, 0.0005), 0, 1);
    if (opacity <= 0) return;
    c.save();
    c.globalAlpha *= opacity;
    c.translate(boundNumber(p, 'x', V, 0), boundNumber(p, 'y', V, 0));
    const turn = num(p.rotate) + boundNumber(p, 'rotate', V, 0);
    if (turn) {
      const [ox, oy] = pivotOf(p);
      c.translate(ox, oy); c.rotate(turn * DEG); c.translate(-ox, -oy);
    }
    if (p.bind?.reveal?.v && p.type !== 'arc') {
      // Only a share of it shows, from one side: a bar.
      const part = clamp(boundNumber(p, 'reveal', V, 1, 0.0005), 0, 1), from = p.revealFrom ?? 'bottom', w = p.w * part, h = p.h * part;
      c.beginPath();
      if (from === 'left') c.rect(p.x, p.y, w, p.h);
      else if (from === 'right') c.rect(p.x + p.w - w, p.y, w, p.h);
      else if (from === 'top') c.rect(p.x, p.y, p.w, h);
      else c.rect(p.x, p.y + p.h - h, p.w, h);
      c.clip();
    }
    if (p.type === 'text') text(c, p, V, px);
    else if (p.type === 'arc') arc(c, p, V);
    else if (p.type === 'scale') scale(c, p, V);
    else if (p.type === 'tape') tape(c, p, V);
    else if (p.type === 'image') image(c, p, picture);
    else shape(c, p, V, px);
    c.restore();
  }
  /// What a part turns around: its own pivot, else its middle.
  const pivotOf = (p) => (Array.isArray(p.pivot) ? [num(p.pivot[0]), num(p.pivot[1])] : [p.x + p.w / 2, p.y + p.h / 2]);

  /// Where a component of this size lies in a box: as large as fits, in the middle.
  function place(def, w, h) {
    const k = Math.min(w / def.width, h / def.height);
    return { k, x: (w - def.width * k) / 2, y: (h - def.height * k) / 2 };
  }

  const INNER_RING = 0.58; // of a knob with two rings: how large the inner one is (kit.js draws it so)
  /// Draws a filled-in component in w x h. V: { get(formula, fallback) }; picture(asset): a loaded image or null;
  /// lit: touch areas to mark, [{ area, how: 'pressed' | 'selected' | 'outer' | 'inner' (that ring of a knob) }]. V.live === false: the values are old, and it says so.
  /// seen: what redraw() keeps: the parts before the first one that shows a value are kept as a picture there.
  function draw(c, w, h, def, V, { picture = null, lit = [], dpr = 1 } = {}, seen = null) {
    c.clearRect(0, 0, w, h);
    const { k, x, y } = place(def, w, h);
    const parts = (on, list) => { on.save(); on.translate(x, y); on.scale(k, k); for (const p of list) drawPart(on, p, V, k * dpr, picture); on.restore(); };
    const live = def.parts.findIndex((p) => p.value || Object.values(p.bind ?? {}).some((b) => b?.v)), still = def.parts.slice(0, live < 0 ? undefined : live);
    // (Fewer are drawn as quickly as their picture.)
    if (seen && still.length > 3 && globalThis.CockpitGauges) CockpitGauges.under(c, dpr, seen, [def, w, h, ...still.filter((p) => p.type === 'image').map((p) => picture?.(p.asset))], (on) => parts(on, still));
    else parts(c, still);
    parts(c, def.parts.slice(still.length));
    c.save();
    c.translate(x, y); c.scale(k, k);
    for (const { area: a, how } of lit) {
      c.fillStyle = how === 'pressed' ? 'rgba(255,255,255,0.14)' : 'rgba(41,204,92,0.3)';
      if (how === 'outer' || how === 'inner') {
        const cx = a.x + a.w / 2, cy = a.y + a.h / 2, r = Math.min(a.w, a.h) / 2, inner = r * INNER_RING;
        c.beginPath();
        c.arc(cx, cy, how === 'inner' ? inner : r, 0, Math.PI * 2);
        if (how === 'outer') c.arc(cx, cy, inner, 0, Math.PI * 2, true);
      } else box(c, a.x, a.y, a.w, a.h, Math.min(a.w, a.h) * (a.type === 'turn' ? 0.5 : 0.12));
      c.fill();
    }
    if (V.live === false && formulas(def).length) {
      c.fillStyle = 'rgba(0,0,0,0.45)';
      c.fillRect(0, 0, def.width, def.height);
      words(c, 'NO DATA', def.width / 2, def.height / 2, clamp(Math.min(def.width / 6, def.height / 4), 6, 40), '#ff8a80', { max: def.width * 0.9 });
    }
    c.restore();
  }

  /// The same, but only when it would look different from last time (a screen has many of these). seen: {} at first,
  /// kept by the caller. Returns whether it was drawn. (It scales the canvas to dpr itself, only when it draws: see
  /// redraw() in gauges.js.)
  function redraw(c, w, h, def, V, { picture = null, lit = [], dpr = 1 } = {}, seen) {
    if (seen.def !== def) seen.follows = formulas(def).length > 0; // (values that stop say nothing about one that shows none)
    const how = [w, h, dpr, seen.follows && V.live, ...lit.flatMap(({ area: a, how }) => [a.x, a.y, a.w, a.h, how])].join();
    const still = ({ look, slack, was }) => { const now = look(V); return Object.is(now, was) || (typeof now === 'number' && Math.abs(now - was) <= slack); };
    // (Another canvas is empty, whatever was drawn on the last one.)
    if (seen.on === c && seen.def === def && seen.how === how && seen.looks.every(still) && [...seen.pictures].every(([a, img]) => picture(a) === img)) return false;
    Object.assign(seen, { on: c, def, how, looks: [], pictures: new Map() });
    const shown = (look, slack) => { const was = look(V); seen.looks.push({ look, slack, was }); return was; };
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw(c, w, h, def, { live: V.live, shows: shown }, { lit, dpr, picture: picture && ((a) => { if (!seen.pictures.has(a)) seen.pictures.set(a, picture(a)); return seen.pictures.get(a); }) }, seen);
    return true;
  }

  /// In place of a component that is not there any more.
  function drawMissing(c, w, h, name) {
    c.clearRect(0, 0, w, h);
    c.strokeStyle = '#8c99a6'; c.lineWidth = 1; c.setLineDash([6, 4]); c.strokeRect(1, 1, w - 2, h - 2); c.setLineDash([]);
    words(c, `No component "${name}"`, w / 2, h / 2, clamp(h * 0.14, 8, 18), '#8c99a6', { max: w * 0.9 });
  }

  /// Pictures by their name, loaded when first drawn: (asset) => the image, or null until it is there. loaded(): one is.
  function pictures(loaded = null) {
    const all = new Map();
    return (asset) => {
      if (!asset) return null;
      let img = all.get(asset);
      if (!img || (img.failed && performance.now() - img.failed > 5000)) {
        img = new Image();
        img.onload = loaded;
        img.onerror = () => { img.failed = performance.now(); }; // asked for again later
        img.src = `/asset/${asset}`;
        all.set(asset, img);
      }
      return img.complete && img.naturalWidth ? img : null;
    };
  }

  // ---- touch areas ----
  /// The position a control is in: the nearest value; -1 when it has none.
  function positionOf(area, v) {
    let best = -1;
    (area.positions ?? []).forEach((p, i, all) => { if (best < 0 || Math.abs(p.value - v) < Math.abs(all[best].value - v)) best = i; });
    return best;
  }
  /// The position a tap at (x, y) asks for, the control being in position now. -1: none.
  function choose(area, now, x, y) {
    const all = area.positions ?? [];
    if (!all.length) return -1;
    if (area.tap === 'next') return (now + 1) % all.length;
    if (area.tap === 'updown') {
      // Up or right: the next one. Down or left: the one before.
      const up = area.h >= area.w ? y < area.y + area.h / 2 : x > area.x + area.w / 2;
      return clamp(now + (up ? 1 : -1), 0, all.length - 1);
    }
    let best = 0;
    all.forEach((p, i) => { if (far(area, p, x, y) < far(area, all[best], x, y)) best = i; });
    return best;
  }
  const far = (area, p, x, y) => Math.hypot(num(p.x, area.x + area.w / 2) - x, num(p.y, area.y + area.h / 2) - y);
  /// The position a finger that pulls the control has reached at (x, y), coming from position i: a lever is pulled as
  /// often as it is tapped. The next one must be clearly nearer, so that it does not flutter halfway.
  function pulled(area, i, x, y) {
    const all = area.positions ?? [];
    if (area.tap === 'next' || area.tap === 'updown' || !all[i]) return i;
    const to = choose(area, i, x, y);
    return far(area, all[to], x, y) < 0.7 * far(area, all[i], x, y) ? to : i;
  }
  /// Where a finger can take hold of an area: a slider's reaches a little further than its way, so that the handle can
  /// also be taken at its outer half when it stands at an end. Never beyond the component, width x height.
  function touched(a, width = Infinity, height = Infinity) {
    if (a.type !== 'slide') return a;
    const more = Math.max(a.w, a.h) / 10, [x, y] = a.h >= a.w ? [0, more] : [more, 0];
    const l = Math.max(Math.min(0, a.x), a.x - x), t = Math.max(Math.min(0, a.y), a.y - y);
    return { ...a, x: l, y: t, w: Math.min(Math.max(width, a.x + a.w), a.x + a.w + x) - l, h: Math.min(Math.max(height, a.y + a.h), a.y + a.h + y) - t };
  }
  /// A slider moved by (dx, dy) from where it stood at value.
  function slide(area, value, dx, dy) {
    const min = num(area.min), max = num(area.max, 100), upright = area.h >= area.w;
    const inside = (v) => clamp(v, Math.min(min, max), Math.max(min, max)), step = num(area.step);
    const v = inside(value + (upright ? -dy / area.h : dx / area.w) * (max - min));
    // (Steps need not end at the end: 0 to 5 in steps of 2.)
    return Number((step > 0 ? inside(Math.round((v - min) / step) * step + min) : v).toFixed(6));
  }
  /// An event with {} replaced by the number. Key events take whole numbers.
  const eventWith = (event, v) => event.replaceAll('{}', String(event.startsWith('K:') ? Math.round(v) : Number(v.toFixed(6))));

  globalThis.CockpitComponents = { resolve, fill, valuesOf, chosen, gaugeSet, gaugeIn, controlsIn, cockpitOf, fillFormula, fillText, plain, simple, resized, inGroup, areasOf, formulas, mapValue, format, draw, redraw, drawPart, drawMissing, pictures, place, pivotOf, positionOf, choose, pulled, touched, slide, eventWith, unitOf, apart, INNER_RING };
}
