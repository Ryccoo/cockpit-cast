// Arranging the items of a layout, for the layout editor: groups, what is in front of what, aligning, dividing the
// layout, guides that a drag snaps to, copy and paste; and the two lists beside the layout: the bar between them, names of
// items. Only the sums: nothing here draws or knows the page (host/test/arrange.test.mjs).
//
// An item is { id, type, x, y, w, h, options, group? }. The items of a layout are drawn in list order, the last one on
// top. A group is a name that its items share: screens need not know it, and an older CockpitCast just ignores it.
'use strict';
{
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const LEAST = 10; // the smallest width and height the host takes

  /// What a list calls a component on a layout: the name it has there, then what it is. The name is in the text field
  /// "label", which the editor fills in too, or else in the first field.
  function called({ name, fields = [] }, values = {}) {
    const words = fields.find((x) => x.id === 'label' && x.kind === 'text'), f = words ?? fields[0];
    const own = words || (f?.kind === 'text' && /^(name|title|label)\b/i.test(f.name)) ? String(values[f.id] ?? f.value ?? '').replace(/\s+/g, ' ').trim() : '';
    return own ? `${own} \u00b7 ${name}` : name;
  }

  /// Two lists, one above the other, share a height: the part of the upper one after the bar between them moved by dy.
  function share(upper, lower, dy, least) {
    const all = upper + lower;
    return clamp((upper + dy) / all, least / all, 1 - least / all);
  }

  /// The box around these items.
  const bounds = (items) => {
    const x = Math.min(...items.map((g) => g.x)), y = Math.min(...items.map((g) => g.y));
    return { x, y, w: Math.max(...items.map((g) => g.x + g.w)) - x, h: Math.max(...items.map((g) => g.y + g.h)) - y };
  };

  /// What moves as one: a whole group, or a loose item. In the order they are drawn.
  function units(gauges) {
    const out = [], groups = new Map();
    for (const g of gauges) {
      if (!g.group) { out.push([g]); continue; }
      if (!groups.has(g.group)) { groups.set(g.group, []); out.push(groups.get(g.group)); }
      groups.get(g.group).push(g);
    }
    return out;
  }

  /// These ids, and the rest of every group they are in.
  const whole = (gauges, ids) => {
    const names = new Set(gauges.filter((g) => ids.includes(g.id)).map((g) => g.group).filter(Boolean));
    return gauges.filter((g) => ids.includes(g.id) || names.has(g.group)).map((g) => g.id);
  };

  /// This name, or the first free one after it: Engine, Engine 2, Engine 3.
  function free(name, taken) {
    const base = name.replace(/ \d+$/, '').slice(0, 36);
    for (let n = 2; taken.has(name); n++) name = `${base} ${n}`;
    return name;
  }
  const groupNames = (gauges) => new Set(gauges.map((g) => g.group).filter(Boolean));
  /// dial1, dial2, ...: the first one no item has.
  const newId = (gauges, type) => { let n = 1; while (gauges.some((g) => g.id === `${type}${n}`)) n++; return `${type}${n}`; };

  /// The layout's items with these as one group. Its items are drawn one after the other from then on, where the one
  /// on top was: nothing outside can be between them.
  function group(gauges, ids) {
    const mine = gauges.filter((g) => ids.includes(g.id)), rest = gauges.filter((g) => !ids.includes(g.id));
    const name = free('Group 1', groupNames(rest));
    const at = gauges.slice(0, gauges.findLastIndex((g) => ids.includes(g.id))).filter((g) => !ids.includes(g.id)).length;
    return [...rest.slice(0, at), ...mine.map((g) => ({ ...g, group: name })), ...rest.slice(at)];
  }
  /// A group of one is none.
  const tidy = (gauges) => { const alone = new Set(units(gauges).filter((u) => u.length === 1).map(([g]) => g.id)); return ungroup(gauges, [...alone]); };
  /// These items out of their group. One from the middle of it is drawn right after the group then: nothing is between its items.
  const ungroup = (gauges, ids) => units(gauges.map((g) => { if (!ids.includes(g.id) || !g.group) return g; const { group: _, ...loose } = g; return loose; })).flat();

  /// Moves the chosen entries of a list: to the end ('front'), one on ('forward'), one back ('backward') or to the
  /// start ('back').
  function shifted(list, chosen, to) {
    const out = [...list];
    if (to === 'front' || to === 'back') {
      const mine = out.filter(chosen), rest = out.filter((x) => !chosen(x));
      return to === 'front' ? [...rest, ...mine] : [...mine, ...rest];
    }
    const step = to === 'forward' ? 1 : -1;
    for (let i = step > 0 ? out.length - 2 : 1; i >= 0 && i < out.length; i -= step) if (chosen(out[i]) && !chosen(out[i + step])) [out[i], out[i + step]] = [out[i + step], out[i]];
    return out;
  }
  /// The items in another order. Some items of one group change places inside it; all else moves by whole groups.
  function order(gauges, ids, to) {
    const all = units(gauges), inside = all.find((u) => u.length > 1 && ids.every((id) => u.some((g) => g.id === id)) && u.length > ids.length);
    if (inside) return all.flatMap((u) => (u === inside ? shifted(u, (g) => ids.includes(g.id), to) : u));
    return shifted(all, (u) => u.some((g) => ids.includes(g.id)), to).flat();
  }

  const moveBy = (items, dx, dy) => { for (const g of items) { g.x = Math.round(g.x + dx); g.y = Math.round(g.y + dy); } };
  /// The units of what is chosen; inside a group its items are units of their own.
  const chosenUnits = (gauges, ids, inside) => {
    const mine = gauges.filter((g) => ids.includes(g.id));
    return inside ? mine.map((g) => [g]) : units(mine);
  };

  /// Lines them up: 'left', 'center', 'right', 'top', 'middle' or 'bottom'. One alone goes to that place of the layout.
  function align(gauges, ids, how, layout, inside = false) {
    const list = chosenUnits(gauges, ids, inside), box = list.length > 1 ? bounds(list.flat()) : { x: 0, y: 0, w: layout.width, h: layout.height };
    for (const u of list) {
      const b = bounds(u);
      moveBy(u, { left: box.x - b.x, center: box.x + (box.w - b.w) / 2 - b.x, right: box.x + box.w - b.w - b.x }[how] ?? 0, { top: box.y - b.y, middle: box.y + (box.h - b.h) / 2 - b.y, bottom: box.y + box.h - b.h - b.y }[how] ?? 0);
    }
  }
  /// The same gap between all of them, the outer two stay. axis: 'x' or 'y'.
  function distribute(gauges, ids, axis, inside = false) {
    const size = axis === 'x' ? 'w' : 'h', list = chosenUnits(gauges, ids, inside).map((u) => ({ u, b: bounds(u) })).sort((a, b) => a.b[axis] - b.b[axis] || a.b[size] - b.b[size]);
    if (list.length < 3) return;
    const all = bounds(list.flatMap(({ u }) => u)), gap = (all[size] - list.reduce((n, { b }) => n + b[size], 0)) / (list.length - 1);
    let at = all[axis];
    for (const { u, b } of list) { moveBy(u, axis === 'x' ? at - b.x : 0, axis === 'y' ? at - b.y : 0); at += b[size] + gap; }
  }

  /// These items as they are when the box around them (from) becomes the box to. Text grows with them.
  function fit(items, from, to) {
    const kx = to.w / from.w, ky = to.h / from.h, k = Math.min(kx, ky);
    for (const g of items) {
      // Both edges are rounded, so that items that touch still touch.
      const x = Math.round(to.x + (g.x - from.x) * kx), y = Math.round(to.y + (g.y - from.y) * ky);
      const right = Math.round(to.x + (g.x + g.w - from.x) * kx), below = Math.round(to.y + (g.y + g.h - from.y) * ky);
      Object.assign(g, { x, y, w: Math.max(LEAST, right - x), h: Math.max(LEAST, below - y) });
      if (g.type === 'label' && k !== 1) g.options = { ...g.options, size: clamp(Math.round((g.options?.size || 22) * k * 10) / 10, 6, 200) };
    }
  }
  /// A layout of w x h, divided for n: 'columns', 'rows', or a 'grid' with cells near the shape 4:3 and few empty ones.
  function cells(n, how, w, h) {
    let cols = how === 'columns' ? n : 1;
    if (how === 'grid') {
      const off = (c) => { const r = Math.ceil(n / c); return Math.abs(Math.log(w / c / (h / r) / (4 / 3))) + (c * r - n) / n; };
      for (let c = 2; c <= n; c++) if (off(c) < off(cols)) cols = c;
    }
    const rows = Math.ceil(n / cols), at = (i, of, size) => Math.round((i * size) / of);
    return Array.from({ length: n }, (_, i) => {
      const c = i % cols, r = Math.floor(i / cols), x = at(c, cols, w), y = at(r, rows, h);
      return { x, y, w: at(c + 1, cols, w) - x, h: at(r + 1, rows, h) - y };
    });
  }
  /// Divides the whole layout between what is chosen, in the order it stands there now: row by row, each from left to right.
  /// A display fills its part (its picture keeps its own shape in it), and so does a plate; all else keeps its shape and
  /// stands in the middle.
  function split(gauges, ids, how, layout, inside = false) {
    const mid = ({ b }, a) => (a === 'x' ? b.x + b.w / 2 : b.y + b.h / 2), list = [];
    let left = chosenUnits(gauges, ids, inside).map((u) => ({ u, b: bounds(u) })).sort((a, b) => mid(a, 'y') - mid(b, 'y'));
    while (left.length) {
      // Those whose middle is inside the height of the first one stand beside it.
      const { b } = left[0], row = left.filter((o) => mid(o, 'y') <= b.y + b.h);
      list.push(...row.sort((a, c) => mid(a, 'x') - mid(c, 'x')));
      left = left.filter((o) => !row.includes(o));
    }
    // Side by side already, only not quite in line: from left to right.
    const above = list.some((o) => list.some((p) => p !== o && mid(o, 'x') >= p.b.x && mid(o, 'x') <= p.b.x + p.b.w));
    if (how === 'columns' && !above) list.sort((a, b) => mid(a, 'x') - mid(b, 'x'));
    cells(list.length, how, layout.width, layout.height).forEach((c, i) => {
      const { u, b } = list[i];
      if (u.length === 1 && ['glass', 'panel'].includes(u[0].type)) return Object.assign(u[0], c);
      const k = Math.min(c.w / b.w, c.h / b.h), w = b.w * k, h = b.h * k;
      fit(u, b, { x: c.x + (c.w - w) / 2, y: c.y + (c.h - h) / 2, w, h });
    });
  }

  /// What a drag can snap to: the edges and the parts of the layout (2: the middle, 3: thirds, 4: quarters; 1: none), and
  /// the edges and the middle of the other items.
  function lines(layout, parts, others) {
    const own = (size) => [0, size, ...Array.from({ length: parts - 1 }, (_, i) => (size * (i + 1)) / parts)];
    return { x: [...new Set([...own(layout.width), ...others.flatMap((g) => [g.x, g.x + g.w / 2, g.x + g.w])])], y: [...new Set([...own(layout.height), ...others.flatMap((g) => [g.y, g.y + g.h / 2, g.y + g.h])])] };
  }
  /// The middle of each part of the layout, for the middle of an item: a gauge in the middle of the left third.
  const middles = (size, parts) => Array.from({ length: parts }, (_, i) => (size * (i + 0.5)) / parts);
  /// The nearest line to one of these places (start, middle and end of an item), not farther than reach: { by: how far to
  /// move, at: the line }, or null. middles: lines for the middle only.
  function nearest(places, list, reach, middles = []) {
    let best = null;
    const see = (p, at) => { if (Math.abs(at - p) <= reach && (!best || Math.abs(at - p) < Math.abs(best.by))) best = { by: at - p, at }; };
    for (const p of places) for (const at of list) see(p, at);
    for (const at of middles) see(places[1], at);
    return best;
  }

  /// To take along: these items as they are, and where they come from.
  const copied = (gauges, ids, layout) => ({ from: layout.id, gauges: tidy(clone(gauges.filter((g) => ids.includes(g.id)))) });
  /// The copied items for this layout: with ids and group names nobody has there, at the place they had (times: how often
  /// they were pasted beside themselves already), smaller when they do not fit.
  function pasted(clip, gauges, layout, times = 0) {
    const items = clone(clip.gauges), taken = [...gauges], names = groupNames(gauges), fresh = new Map();
    for (const g of items) {
      g.id = newId(taken, g.type);
      taken.push(g);
      if (!g.group) continue;
      if (!fresh.has(g.group)) { fresh.set(g.group, free(g.group, names)); names.add(fresh.get(g.group)); }
      g.group = fresh.get(g.group);
    }
    const b = bounds(items), k = Math.min(1, layout.width / b.w, layout.height / b.h), w = b.w * k, h = b.h * k, beside = 25 * times;
    fit(items, b, { x: clamp(b.x + beside, 0, layout.width - w), y: clamp(b.y + beside, 0, layout.height - h), w, h });
    return items;
  }

  /// Where a box goes when this is typed as its x, y, w or h: never out of sight, and nothing that the host refuses, also not
  /// for the items in the box.
  function typed({ x, y, w, h }, k, text, keepShape, { width: W, height: H }, items = []) {
    const to = { x, y, w, h }, v = Number(text), farX = Math.max(0, ...items.map((g) => g.x - x)), farY = Math.max(0, ...items.map((g) => g.y - y));
    if (text === '' || !Number.isFinite(v)) return to;
    if (k === 'x') to.x = Math.round(clamp(v, Math.max(-W, 10 - w), Math.min(W - 10, 2 * W - farX)));
    else if (k === 'y') to.y = Math.round(clamp(v, Math.max(-H, 10 - h), Math.min(H - 10, 2 * H - farY)));
    else {
      // (One less for the last item: its place is rounded.)
      const mine = k === 'w', most = (size, at, far, all) => Math.min((2 * all) / size, far ? (2 * all - 1 - at) / far : Infinity);
      const f = clamp(v / to[k], 10 / (keepShape ? Math.min(w, h) : to[k]), Math.min(keepShape || mine ? most(w, x, farX, W) : Infinity, keepShape || !mine ? most(h, y, farY, H) : Infinity));
      if (keepShape || mine) to.w = Math.round(w * f);
      if (keepShape || !mine) to.h = Math.round(h * f);
    }
    return to;
  }

  globalThis.CockpitArrange = { called, share, bounds, units, whole, free, groupNames, newId, group, ungroup, tidy, order, align, distribute, fit, cells, split, lines, middles, nearest, typed, copied, pasted };
}
