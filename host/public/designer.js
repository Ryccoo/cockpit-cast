'use strict';
// The Components section of the CockpitCast window (editor.html): people build their own instruments, switches and
// panels here (components.js, docs/components.md). First the library, with a picture of each; then one of them, to
// change: put controls on it that work at once, or parts, shapes and touch areas of one's own, and try it with the
// mouse as with a finger. Also what the Layouts section needs of it: the settings of a component placed there, and
// the window that finds a value or a switch of the cockpit.
// Uses editor.html's globals ($, clone, clamp, send, V, dataMode, setTab, showErr, ...) once it is loaded.

const Designer = (() => {
  const C = CockpitComponents, KIT = CockpitKit;
  /// An element: h('button', { class, onclick, ... }, children...).
  const h = (tag, props = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on')) (e.handlers ??= {})[k] = e[k] = v;
      else if (k === 'value' || k === 'checked') e[k] = v;
      else if (k === 'class') e.className = v;
      else if (k === 'style') e.style.cssText = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    e.append(...kids.flat(3).filter((x) => x !== null && x !== undefined && x !== false));
    return e;
  };
  /// Makes the elements in box like these new ones, but keeps those that are there: the field a person types in keeps
  /// the cursor, and the button they are about to click is still the same one.
  function patchKids(box, list) {
    const had = [...box.childNodes];
    list.forEach((k, i) => (had[i] ? patch(had[i], k) : box.append(k)));
    had.slice(list.length).forEach((k) => k.remove());
  }
  function patch(old, now) {
    if (old.nodeName !== now.nodeName || old.type !== now.type || !now.attributes !== !old.attributes) return old.replaceWith(now);
    if (!now.attributes) { if (old.data !== now.data) old.data = now.data; return; }
    // (What a person folded stays folded, unless it is kept somewhere.)
    const theirs = (name) => name === 'open' && !now.handlers?.ontoggle;
    for (const { name } of [...old.attributes]) if (!now.hasAttribute(name) && !theirs(name)) old.removeAttribute(name);
    for (const { name, value } of now.attributes) if (old.getAttribute(name) !== value && !theirs(name)) old.setAttribute(name, value);
    for (const k of Object.keys({ ...old.handlers, ...now.handlers })) old[k] = now.handlers?.[k] ?? null;
    old.handlers = now.handlers;
    const [value, checked] = [now.value, now.checked];
    patchKids(old, [...now.childNodes]);
    if (value !== undefined && old.value !== value) old.value = value;
    if (checked !== undefined && old.checked !== checked) old.checked = checked;
  }
  const byId = (id) => document.getElementById(id);
  const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const api = async (path, body) => {
    const r = await fetch(path, body === undefined ? {} : { method: 'POST', body: body instanceof Blob ? body : JSON.stringify(body) });
    if (r.status === 403) throw new Error('this works only on the sim PC');
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    return j;
  };
  const picture = C.pictures();
  const short = (v) => String(+(+v).toFixed(3));

  // ---- state ----
  let lib = [];              // every component, from the host
  let readyMade = {};        // those that came with CockpitCast: id -> 'same', 'changed' or 'deleted' here
  let d = null;              // the one being edited (a copy)
  let filled = null;         // d with its fields filled in: the same parts as d has
  let drawn = null;          // that as it is drawn: ready-made parts turned into simple ones
  let theme = 'graphite';    // the plate to look at it on
  let base = '';             // the host's copy it was made from, as text: another window may change it meanwhile
  let dirty = false, undo = [], redo = [], waitFor = null;
  let replaced = null;       // a component the host was asked to delete or put back: what comes then takes the place of d
  let dragging = false;
  let sel = [];              // the parts and touch areas selected (objects of d)
  let tests = {};            // Demo: a value of the cockpit -> the number typed in to try it
  let side = 'add';          // what the right side shows: 'add' | 'part' | 'whole'
  let trying = null;         // "Try it": { lit, stop }, the touch areas as a screen has them; null while it is edited
  let putOn = null;          // where to put it once it is saved: { layout }
  let errors = {};           // formula -> why it does not work (from the host)
  let problems = [], checkTimer = null;
  let boxes = [];            // [{ el, item }]: the frames over the drawing
  let scale = 1;

  // ---- what can be added ----
  const MID = () => ({ x: Math.round(d.width * 0.3), y: Math.round(d.height * 0.3) });
  const size = (w, hh = w) => ({ w: Math.round(Math.min(w, d.width)), h: Math.round(Math.min(hh, d.height)) });
  const SHAPES = {
    Triangle: [[0.5, 0], [1, 1], [0, 1]], Needle: [[0.5, 0], [0.72, 0.09], [0.66, 1], [0.34, 1], [0.28, 0.09]], Arrow: [[0.5, 0], [1, 0.45], [0.68, 0.45], [0.68, 1], [0.32, 1], [0.32, 0.45], [0, 0.45]],
    Lever: [[0.5, 0], [0.9, 0.08], [1, 0.25], [0.72, 1], [0.28, 1], [0, 0.25], [0.1, 0.08]], 'Six sides': [[0.25, 0], [0.75, 0], [1, 0.5], [0.75, 1], [0.25, 1], [0, 0.5]], Line: [[0, 0.5], [1, 0.5]],
  };
  const ADD_PARTS = {
    Rectangle: () => ({ type: 'rect', ...size(60, 40), radius: 4, fill: '@key', shade: 'raised', bevel: 1.2 }),
    Circle: () => ({ type: 'ellipse', ...size(50), fill: '@key', shade: 'round', bevel: 1.2 }),
    Shape: () => ({ type: 'path', ...size(20, 60), points: SHAPES.Needle, fill: '@white' }),
    Text: () => ({ type: 'text', ...size(80, 24), text: 'TEXT', size: 14, color: '@ink' }),
    Number: () => ({ type: 'text', ...size(80, 30), value: '{ias}', size: 22, color: '@green', font: 'mono' }),
    'Round scale': () => ({ type: 'scale', ...size(Math.min(d.width, d.height) * 0.9), from: -130, to: 130, min: 0, max: 100, major: 20, minor: 5, size: 14, color: '@white' }),
    Arc: () => ({ type: 'arc', ...size(80), from: -130, to: 130, line: 8, color: '@green' }),
    Strip: () => ({ type: 'tape', ...size(60, 140), value: '{ias}', span: 100, major: 20, minor: 10, size: 14, color: '@white' }),
  };
  const ADD_AREAS = {
    'Press': () => ({ type: 'press', ...size(60), events: [] }),
    'Positions': () => ({ type: 'choose', ...size(100, 80), tap: 'nearest', positions: [] }),
    'Turn': () => ({ type: 'turn', ...size(70), inc: [], dec: [] }),
    'Slide': () => ({ type: 'slide', ...size(50, 120), min: 0, max: 100, step: 1, events: [] }),
  };
  const PART_NAMES = { rect: 'Rectangle', ellipse: 'Circle', path: 'Shape', text: 'Text', image: 'Picture', arc: 'Arc', scale: 'Round scale', tape: 'Strip of numbers' };
  const AREA_NAMES = { press: 'Press', choose: 'Positions', turn: 'Turn', slide: 'Slide' };
  const isArea = (p) => p.type in AREA_NAMES;
  const kindOf = (p) => (p.type === 'kit' ? KIT.PARTS[p.kit].name : p.type === 'group' ? 'Control' : PART_NAMES[p.type] || AREA_NAMES[p.type]);
  // A control by what is written on it: "PITOT HEAT", then what it is: "Switch".
  const labelOf = (p) => (p.type === 'group' && p.fields.find((f) => f.kind === 'text' && f.value)?.value) || '';
  const nameOf = (p) => labelOf(p) || p.name || (p.type === 'text' && (p.text || p.value)) || (p.kit === 'label' && p.text) || kindOf(p);

  // ---- the fields of the property forms: [key, label, kind, extra] ----
  const LOOK = [['fill', 'Fill', 'color'], ['stroke', 'Outline', 'color'], ['line', 'Outline width', 'num', '2'], ['shade', 'Light', 'pick', [['flat', 'Flat'], ['soft', 'Plate'], ['raised', 'Raised'], ['sunken', 'Sunken'], ['round', 'Round'], ['dome', 'Glass'], ['metal', 'Turned metal'], ['tube', 'Tube'], ['ridge', 'Ridge (for what turns)'], ['drum', 'Drum']]], ['bevel', 'Edge in the light', 'num', '0'], ['shadow', 'Shadow', 'num', '0'], ['glow', 'Glow', 'num', '0']];
  const NUMBERS = [['decimals', 'Digits after the point', 'num', '0'], ['pad', 'Digits before it, at least', 'num', '0'], ['factor', 'Multiplied by', 'num', '1'], ['names', 'Words for values', 'names']];
  const TEXT = [['size', 'Text size', 'num', '20'], ['color', 'Colour', 'color']];
  const FORMS = {
    rect: [['radius', 'Round corners', 'num', '0'], ...LOOK],
    ellipse: LOOK,
    path: [['points', 'Shape', 'points'], ['closed', 'Closed', 'check', true], ...LOOK],
    text: [['text', 'Text', 'text', 'Use {} for the value'], ['value', 'Value', 'value'], ...TEXT, ['align', 'Side', 'pick', [['center', 'Middle'], ['left', 'Left'], ['right', 'Right']]], ['bold', 'Bold', 'check', true], ['font', 'Letters', 'pick', [['sans', 'Normal'], ['mono', 'Equal width']]], ['glow', 'Glow', 'num', '0'], ...NUMBERS],
    image: [['asset', 'Picture', 'asset'], ['fit', 'Shape', 'pick', [['contain', 'Keep'], ['fill', 'Stretch']]]],
    arc: [['from', 'From angle (0 is up)', 'num', '-120'], ['to', 'To angle', 'num', '120'], ['line', 'Width', 'num', '10'], ['color', 'Colour', 'color'], ['min', 'From angle stands for', 'num', '0'], ['max', 'To angle stands for', 'num', '100'], ['start', 'Drawn from value', 'num', 'all'], ['end', 'Drawn to value', 'num', 'all']],
    scale: [['from', 'From angle (0 is up)', 'num', '-120'], ['to', 'To angle', 'num', '120'], ['min', 'Lowest number', 'num', '0'], ['max', 'Highest number', 'num', '100'], ['major', 'A number each', 'num'], ['minor', 'A mark each', 'num'], ['labels', 'Numbers', 'pick', [['inside', 'Inside'], ['outside', 'Outside'], ['none', 'None']]], ...TEXT, ['line', 'Mark width', 'num', '3'], ['mark', 'Mark length', 'num', 'fits'], ...NUMBERS],
    tape: [['value', 'Value', 'value'], ['span', 'Shows at a time', 'num', '100'], ['major', 'A number each', 'num', '20'], ['minor', 'A mark each', 'num'], ['wrap', 'Starts again after', 'num', 'never'], ['min', 'Lowest number', 'num', 'none'], ['max', 'Highest number', 'num', 'none'], ['side', 'Marks', 'pick', [['start', 'Left or top'], ['end', 'Right or bottom']]], ...TEXT, ['line', 'Mark width', 'num', '2'], ...NUMBERS],
    press: [['events', 'When pressed', 'events'], ['release', 'When let go', 'events'], ['repeat', 'Held: again each (ms)', 'num', 'never']],
    choose: [['value', 'Position now', 'value'], ['tap', 'A tap goes to', 'pick', [['nearest', 'The nearest position'], ['next', 'The next position'], ['updown', 'Up or down one']]], ['positions', 'Positions', 'positions']],
    turn: [['inc', 'Turned right', 'events'], ['dec', 'Turned left', 'events'], ['push', 'Held for a moment', 'events'], ['incInner', 'Inner ring, right', 'events'], ['decInner', 'Inner ring, left', 'events']],
    slide: [['value', 'Position now', 'value'], ['min', 'Lowest', 'num', '0'], ['max', 'Highest', 'num', '100'], ['step', 'Steps of', 'num', 'any'], ['events', 'Sends ({} is the position)', 'events']],
  };
  // How a value can move or change a part: key -> [name, what the result is, an example table].
  const BINDS = {
    rotate: ['Turns', 'degrees', [[0, 0], [100, 270]]], x: ['Moves left and right', 'to the right', [[0, 0], [1, 20]]], y: ['Moves up and down', 'down', [[0, 0], [1, 20]]],
    show: ['Shows only when', '', null], opacity: ['Fades', '0 to 1', [[0, 0.2], [1, 1]]], reveal: ['Fills up', '0 to 1', [[0, 0], [100, 1]]],
    fill: ['Changes fill colour', 'colour', [[0, '@off'], [1, '@green']]], stroke: ['Changes outline colour', 'colour', [[0, '@off'], [1, '@green']]], color: ['Changes colour', 'colour', [[0, '@off'], [1, '@green']]],
  };
  const COLOR_BINDS = ['fill', 'stroke', 'color'];
  const bindsOf = (p) => Object.keys(BINDS).filter((k) => (COLOR_BINDS.includes(k) ? (k === 'color' ? ['kit', 'text', 'arc', 'scale', 'tape'] : ['rect', 'ellipse', 'path']).includes(p.type) : k !== 'reveal' || p.type !== 'kit'));

  // ---- small inputs ----
  const label = (text, ...kids) => h('label', { class: 'f' }, text, ...kids);
  /// A number, or a $field: empty leaves it out.
  const numInput = (v, set, hint = '') => h('input', { value: v ?? '', placeholder: hint, onchange: (e) => {
    const s = e.target.value.trim().replace(',', '.');
    if (s !== '' && !/\$/.test(s) && !Number.isFinite(Number(s))) { e.target.value = v ?? ''; return; }
    set(s === '' ? undefined : /\$/.test(s) ? s : Number(s));
  } });
  const colorInput = (v, set) => {
    const seen = KIT.color(v, theme), hex = /^#[0-9a-f]{6}/i.test(seen ?? '') ? seen.slice(0, 7) : /^#[0-9a-f]{3}$/i.test(seen ?? '') ? `#${[...seen.slice(1)].map((c) => c + c).join('')}` : '#000000';
    const text = h('input', { value: v ?? '', class: v && !/\$/.test(v) && !/^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(seen ?? '') && v !== 'none' ? 'wrong' : '', title: 'One of the colours above, or #20c060', placeholder: 'usual', spellcheck: 'false', onchange: (e) => set(e.target.value.trim() || undefined) });
    // The colours of the design system first: they belong together, and follow the plate a layout has.
    const known = h('span', { class: 'swatches' }, Object.entries(KIT.NAMES).map(([k, n]) => h('button', { type: 'button', class: v === `@${k}` ? 'on' : '', title: n, style: `background:${KIT.color(`@${k}`, theme)}`, onclick: () => set(`@${k}`) })));
    return h('span', { class: 'col' }, known, h('span', { class: 'row tight' }, h('input', { type: 'color', value: hex, class: 'swatch', title: 'Any other colour', oninput: (e) => { e.target.nextElementSibling.value = e.target.value; }, onchange: (e) => set(e.target.value) }), text));
  };
  const pickInput = (v, options, set) => h('select', { onchange: (e) => set(e.target.value) }, options.map(([k, n]) => { const o = h('option', { value: k }, n); o.selected = k === (v ?? options[0][0]); return o; }));
  const live = (formula) => h('span', { class: 'live', 'data-now': formula ?? '' });
  /// A formula of sim values, with the window to find one and what it is now.
  const valueInput = (v, set, show = (x) => x) => h('span', { class: 'col' },
    h('span', { class: 'row tight' }, h('input', { value: v ?? '', spellcheck: 'false', placeholder: '[LIGHT NAV, bool]', onchange: (e) => set(e.target.value.trim() || undefined) }), h('button', { type: 'button', class: 'small', title: 'Find a value of the cockpit', onclick: () => find('value', set) }, 'Find…')),
    v ? live(show(v)) : null);
  const controlInput = (v, set, show = (x) => x) => h('span', { class: 'col' },
    h('span', { class: 'row tight' }, h('input', { value: v ?? '', spellcheck: 'false', placeholder: 'B:… or L:…', onchange: (e) => set(e.target.value.trim()) }), h('button', { type: 'button', class: 'small', title: 'Find it in the cockpit, by moving it', onclick: () => find('control', set) }, 'Find…')),
    v ? live(show(`[${v}]`)) : null);
  const goodEvent = (e) => /\$/.test(e) || !!CockpitEvents.parse(C.eventWith(e, 1));
  const eventInput = (v, set, { remove = null, fill = (x) => x } = {}) => h('span', { class: 'row tight' },
    h('input', { value: v ?? '', spellcheck: 'false', class: v && !goodEvent(v) ? 'wrong' : '', title: v && !goodEvent(v) ? 'The sim cannot take this event' : v ?? '', placeholder: 'B:… K:… or a key', onchange: (e) => set(e.target.value.trim()) }),
    h('button', { type: 'button', class: 'small', title: 'Find it in the cockpit, by moving it', onclick: () => find('event', set) }, 'Find…'),
    v ? h('button', { type: 'button', class: 'icon', title: 'Test: send it to the sim now', onclick: () => { showErr(''); note(''); send({ type: 'press', event: C.eventWith(fill(v), 0) }); } }, '\u25B6') : null,
    remove ? h('button', { type: 'button', class: 'icon', title: 'Remove', onclick: remove }, '×') : null);
  const eventsInput = (list = [], set, fill) => h('span', { class: 'col' },
    list.map((e, i) => eventInput(e, (v) => set(v ? list.with(i, v) : list.filter((_x, j) => j !== i)), { fill, remove: () => set(list.filter((_x, j) => j !== i)) })),
    list.length < 8 ? h('button', { type: 'button', class: 'small', onclick: () => find('event', (v) => set([...list, v])) }, '+ Add') : null);
  const tableRows = (rows, set, cell, addRow) => h('span', { class: 'col' },
    rows.map((r, i) => h('span', { class: 'row tight' }, numInput(r[0], (v) => set(rows.with(i, [v ?? 0, r[1]]))), h('span', { class: 'muted' }, '→'), cell(r[1], (v) => set(rows.with(i, [r[0], v]))), h('button', { type: 'button', class: 'icon', title: 'Remove', onclick: () => set(rows.filter((_x, j) => j !== i)) }, '×'))),
    h('button', { type: 'button', class: 'small', onclick: () => set([...rows, addRow(rows)]) }, '+ Row'));

  // ---- the library ----
  function onComponents(list, came = {}) {
    lib = list;
    readyMade = came;
    const stored = lib.find((c) => c.id === d?.id);
    if (waitFor && lib.some((c) => c.id === waitFor)) { const id = waitFor; waitFor = null; load(id); }
    else if (d && replaced === d.id) load(d.id, true);
    else if (d && saving === null && (!stored || textOf(stored) !== base)) {
      // Another window did that. What is being made here stays.
      if (!dirty) { if (!finding && !dragging) load(d.id, true); }
      else note(stored ? 'Another window changed this component too. Save keeps yours, Revert takes the other one.' : 'Another window deleted this component. Save puts yours back.');
    }
    replaced = null;
    renderLibrary();
    layoutsChanged();
  }
  /// A component as text: the same for the same content, in whatever order it is written.
  const textOf = (c) => JSON.stringify(c, (k, v) => (k === 'was' ? undefined : v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));
  /// d becomes the host's copy; what is selected stays selected. Each field remembers the short name it has there (was).
  function take(c) {
    const at = d ? sel.map((p) => [isArea(p), (isArea(p) ? d.areas : d.parts).indexOf(p)]) : [];
    d = clone(c);
    for (const f of d.fields) f.was = f.id;
    base = textOf(d);
    sel = at.map(([area, i]) => (area ? d.areas : d.parts)[i]).filter(Boolean);
    dirty = false;
  }
  /// Opens a component to change it; one that is not there (null, or deleted): back to the library.
  function load(id, keep = false) {
    const c = lib.find((x) => x.id === id);
    if (!keep) { side = c && !c.parts.some((p) => p.kit !== 'plate') ? 'add' : 'whole'; stopTrying(); }
    if (!keep || !c) { sel = []; d = null; dirty = false; }
    if (c) take(c);
    saving = null;
    undo = []; redo = [];
    problems = []; // the check that changed() starts tells
    changed(false);
    render();
  }
  function open(id) {
    if (d && d.id === id) return;
    if (dirty && !mayLeave()) return;
    note('');
    load(id);
  }
  let leaveAt = 0;
  function mayLeave() {
    if (Date.now() - leaveAt < 3000) return true;
    leaveAt = Date.now();
    note('Unsaved changes: click again to discard them, or Save first.');
    return false;
  }
  const freeId = (base) => {
    const id = base.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[-_]+|-+$/g, '').slice(0, 50) || 'component';
    let n = id;
    for (let i = 2; lib.some((c) => c.id === n); i++) n = `${id}-${i}`;
    return n;
  };
  function create(component) {
    if (dirty && !mayLeave()) return;
    if (!send({ type: 'saveComponent', component })) return note(AWAY);
    waitFor = component.id;
  }
  const AWAY = 'CockpitCast does not answer: nothing was saved. It connects again by itself; then try once more.';
  let saving = null;         // d as it was sent to the host: saved once the host says so
  let sureAt = 0;
  /// Returns whether it is on its way.
  function save() {
    if (!d || !dirty) return false;
    const stored = lib.find((c) => c.id === d.id);
    if (stored && textOf(stored) !== base && Date.now() - sureAt > 5000) {
      sureAt = Date.now();
      note('Another window changed this component since you opened it. Save again to put yours in its place, or Revert to see the other one.');
      return false;
    }
    // Fields with another short name than before: the layouts keep what they say for them.
    const renamed = Object.fromEntries(d.fields.filter((f) => f.was && f.was !== f.id).map((f) => [f.was, f.id]));
    if (!send({ type: 'saveComponent', component: JSON.parse(textOf(d)), renamed })) { note(AWAY); return false; }
    saving = last;
    return true;
  }
  function onSaved(id) {
    const stored = lib.find((c) => c.id === id), asSent = last === saving;
    if (id !== d?.id || saving === null || !stored) return;
    saving = null;
    // (Steps back to before a short name was changed would not fit the layouts any more.)
    if (d.fields.some((f) => f.was && f.was !== f.id)) undo = redo = [];
    if (!asSent) { base = textOf(stored); for (const f of d.fields) f.was = f.id; last = JSON.stringify(d); return; }
    take(stored);
    changed(false);
    note('');
    render();
    if (putOn) { const { layout } = putOn; putOn = null; putOnLayout(layout, d.id); }
  }
  /// The host refused something.
  function onError(message) { waitFor = putOn = replaced = saving = null; note(message); }
  /// To a layout, saved first if it must be; layout: its id, or '' for a new one.
  function put(layout) {
    if (!dirty) return putOnLayout(layout, d.id);
    if (save()) putOn = { layout };
  }

  // ---- changes ----
  let last = '';             // d as it was before the change being made
  function changed(byPerson = true) {
    const now = d ? JSON.stringify(d) : '';
    if (byPerson && now !== last) {
      undo.push(last);
      if (undo.length > 200) undo.shift();
      redo = [];
      dirty = textOf(d) !== base;
    }
    last = now;
    fillIn();
    askForValues();
    clearTimeout(checkTimer);
    checkTimer = setTimeout(check, 400);
  }
  function fillIn() { filled = d && C.fill(d); drawn = d && C.plain(filled, theme); }
  /// Another size; a plate that filled it fills it again.
  function resize(w, hh) {
    [w, hh] = [clamp(Math.round(w) || 100, 10, 5000), clamp(Math.round(hh) || 100, 10, 5000)];
    for (const p of d.parts) if (p.kit === 'plate' && p.x === 0 && p.y === 0 && p.w === d.width && p.h === d.height) Object.assign(p, { w, h: hh });
    Object.assign(d, { width: w, height: hh });
  }
  /// After a change in a form: draws everything again.
  const edited = () => { changed(); render(); };
  function step(from, to) {
    if (!from.length) return;
    const at = sel.map((p) => [isArea(p), (isArea(p) ? d.areas : d.parts).indexOf(p)]);
    to.push(last);
    last = from.pop();
    d = JSON.parse(last);
    sel = at.map(([area, i]) => (area ? d.areas : d.parts)[i]).filter(Boolean);
    dirty = textOf(d) !== base;
    changed(false);
    render();
  }
  async function check() {
    if (!d || !isLocal) return;
    try { ({ problems } = await api('/api/check-component', { component: d })); } catch (e) { problems = [e.message]; }
    renderProblems();
  }
  function renderProblems() {
    const all = [...new Set([...problems, ...(d ? C.formulas(drawn) : []).filter((f) => errors[f]).map((f) => `"${f}": ${errors[f]}`)])];
    byId('dzProblems').replaceChildren(...all.slice(0, 4).map((p) => h('div', {}, p)));
  }
  const note = (text, good = false) => { byId('dzNote').textContent = text; byId('dzNote').classList.toggle('good', good); };

  // ---- drawing ----
  /// The values components show in this window: from the sim, or in Demo the ones typed in.
  const compiled = new Map(); // formula -> what compile() made of it, or null
  function formulaOf(f) {
    if (!compiled.has(f)) { if (compiled.size > 1000) compiled.clear(); let c = null; try { c = CockpitValues.compile(f); } catch {} compiled.set(f, c); }
    return compiled.get(f);
  }
  const values = { get: (f, fb = 0) => (dataMode === 'demo' ? formulaOf(f)?.eval((k) => tests[k] ?? (k[0] === '[' ? 0 : V.get(k, 0))) ?? fb : V.get(f, fb)) };
  /// The values of the cockpit in these formulas, each once: [{ key, formula }].
  const cockpitValues = (list) => [...new Map(list.flatMap((f) => formulaOf(f)?.refs ?? []).map((r) => [r.key, { key: r.key, formula: r.kind === 'gauge' ? `{${r.key}}` : r.key }])).values()];
  function frame() {
    drawThumbs();
    const cv = byId('dzCanvas');
    if (!d || !cv?.isConnected) return;
    const dpr = sizeCanvas(cv), ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    C.draw(ctx, cv.clientWidth, cv.clientHeight, drawn, values, { picture, dpr, lit: (trying?.lit ?? []).map(({ area, how }) => ({ area, how: how() })).filter((l) => l.how) });
    // The frames follow the parts as values move them.
    for (const b of boxes) {
      const p = b.filled(), n = (prop) => { const x = p.bind?.[prop]; const v = x?.v ? C.mapValue(x.map, values.get(x.v, 0), !!x.step) : 0; return Number.isFinite(v) ? v : 0; };
      const [ox, oy] = C.pivotOf(p), t = `translate(${n('x') * scale}px, ${n('y') * scale}px) rotate(${(p.rotate || 0) + n('rotate')}deg)`;
      if (b.drawn !== t) { b.drawn = t; b.el.style.transformOrigin = `${(ox - p.x) * scale}px ${(oy - p.y) * scale}px`; b.el.style.transform = t; }
    }
  }
  function showNow() {
    for (const el of document.querySelectorAll('[data-now]')) {
      const f = el.dataset.now;
      const text = !f ? '' : errors[f] ? errors[f] : dataMode === 'demo' ? `Demo: ${short(values.get(f))}` : V.live ? `Now: ${short(values.get(f))}` : 'No data: is a flight loaded?';
      if (el.textContent !== text) { el.textContent = text; el.classList.toggle('bad', !!errors[f]); }
    }
    // Why something of a component on a layout does not work, when no line above says it.
    for (const el of document.querySelectorAll('[data-wrong]')) {
      const f = el.parentElement.querySelector('.live.bad') ? null : JSON.parse(el.dataset.wrong).find((x) => errors[x]), text = f ? `"${f}": ${errors[f]}` : '';
      if (el.textContent !== text) el.textContent = text;
    }
  }
  setInterval(() => { if (!document.hidden) showNow(); }, 300);

  // ---- the page ----
  function render() {
    byId('componentsPage').classList.toggle('library', !d);
    renderLibrary(); renderBar(); renderParts(); renderValues(); renderStage(); renderForm(); renderProblems(); showNow();
  }

  // Pictures of components, on cards: drawn once, as in a flight where all is on. A picture (PNG) in one comes later.
  let thumbs = [];           // [{ cv, def, done }]
  const EXAMPLE = (key) => (/percent/i.test(key) ? 100 : /psi|celsius|knots|feet/i.test(key) ? 75 : /degrees/i.test(key) ? 45 : /gallons|pounds/i.test(key) ? 18 : key[0] === '[' ? 1 : 60);
  const example = { get: (f, fb = 0) => formulaOf(f)?.eval(EXAMPLE) ?? fb };
  function card(c, onclick, sub = null) {
    const cv = h('canvas');
    thumbs.push({ cv, def: C.resolve(c), done: false });
    return h('button', { type: 'button', class: 'dzcard', title: c.note ?? c.name, onclick }, cv, h('span', {}, c.name), sub && h('small', {}, sub));
  }
  function drawThumbs() {
    if (!thumbs.length) return;
    thumbs = thumbs.filter((t) => t.cv.isConnected);
    for (const t of thumbs) {
      if (t.done || !t.cv.clientWidth) continue;
      let waits = false;
      const dpr = sizeCanvas(t.cv), ctx = t.cv.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      C.draw(ctx, t.cv.clientWidth, t.cv.clientHeight, t.def, example, { dpr, picture: (a) => { const p = picture(a); waits ||= !p; return p; } });
      t.done = !waits;
    }
  }
  /// The library by its groups, people's own first: [[group, components]].
  function groups(list) {
    const all = new Map([['My components', []]]);
    for (const c of list) { const g = c.group || 'My components'; all.set(g, [...(all.get(g) ?? []), c]); }
    return [...all].filter(([, l]) => l.length);
  }
  let libraryDrawn = '';
  function renderLibrary() {
    const words = byId('dzSearch').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const list = lib.filter((c) => words.every((w) => `${c.name} ${c.group || 'my components'}`.toLowerCase().includes(w))), gone = Object.keys(readyMade).filter((id) => readyMade[id] === 'deleted'), key = JSON.stringify([list, words, gone]);
    if (!d && key !== libraryDrawn) {
      libraryDrawn = key;
      byId('dzLibrary').replaceChildren(...groups(list).flatMap(([g, l]) => [h('h2', {}, g), h('div', { class: 'dzcards' }, l.map((c) => card(c, () => open(c.id))))]), ...(list.length ? [] : [h('div', { class: 'hint' }, 'None has that name.')]), ...(gone.length ? [h('div', { class: 'row', style: 'margin-top:16px' }, h('button', { onclick: () => send({ type: 'restoreComponents', ids: gone }) }, `Bring back the ${gone.length} that came with CockpitCast and were deleted`))] : []));
    }
    renderReady();
  }
  /// On the right, Add: the library again, each to be put on this component as a control that works.
  let readyDrawn = null, readyFor = null;
  function renderReady() {
    if (!d || (readyDrawn === lib && readyFor === d.id)) return;
    readyDrawn = lib;
    readyFor = d.id;
    byId('dzAddReady').replaceChildren(...groups(lib.filter((c) => c.id !== d.id)).flatMap(([g, l]) => [h('div', { class: 'dzgroup' }, g), h('div', { class: 'kit' }, l.map((c) => card(c, () => addControl(c))))]));
  }
  function renderBar() {
    byId('dzTitle').textContent = d?.name ?? '';
    byId('dzPut').replaceChildren(h('option', { value: '' }, 'Put it on a layout…'), ...layouts.map((l) => h('option', { value: l.id }, l.name)), h('option', { value: '+' }, 'A new layout'));
    for (const b of document.querySelectorAll('#dzTry button')) b.classList.toggle('on', (b.dataset.try === '1') === !!trying);
    byId('dzSave').disabled = byId('dzRevert').disabled = !dirty;
    byId('dzUndo').disabled = !undo.length;
    byId('dzRedo').disabled = !redo.length;
    byId('dzDirty').textContent = dirty ? 'Unsaved changes' : '';
  }
  function renderParts() {
    const row = (p, list) => h('div', { class: `item dzpart${sel.includes(p) ? ' active' : ''}`, onclick: (e) => select(p, e.shiftKey || e.ctrlKey) },
      h('span', {}, nameOf(p), nameOf(p) === (p.name || kindOf(p)) ? null : h('small', {}, ` ${p.type === 'group' ? p.name : kindOf(p)}`)),
      h('span', { class: 'dzmove' }, h('button', { class: 'icon', title: 'Forward: over the others', onclick: (e) => { e.stopPropagation(); move(p, list, 1); } }, '▲'), h('button', { class: 'icon', title: 'Back: under the others', onclick: (e) => { e.stopPropagation(); move(p, list, -1); } }, '▼')));
    byId('dzParts').replaceChildren(...(d ? [
      h('h2', {}, 'On it, front to back'), ...[...d.parts].reverse().map((p) => row(p, d.parts)), ...(d.parts.length ? [] : [h('div', { class: 'hint' }, 'Nothing yet.')]),
      ...(d.areas.length ? [h('h2', {}, 'Touch areas'), ...[...d.areas].reverse().map((p) => row(p, d.areas))] : [])] : []));
  }
  function move(p, list, by) {
    const i = list.indexOf(p), j = i + by;
    if (j < 0 || j >= list.length) return;
    list.splice(i, 1);
    list.splice(j, 0, p);
    edited();
  }
  function select(p, more = false) {
    if (p) stopTrying();
    side = p ? 'part' : side === 'part' ? 'whole' : side;
    sel = !p ? [] : more ? (sel.includes(p) ? sel.filter((x) => x !== p) : [...sel, p]) : [p];
    renderParts(); renderStage(); renderForm();
  }
  const snap = (v) => { const s = +byId('dzGrid').value; return s ? Math.round(v / s) * s : Math.round(v * 10) / 10; };

  function renderStage() {
    const wrap = byId('dzStage'), tried = !!trying;
    boxes = [];
    trying?.stop(); // a finger on it: what it holds is let go
    if (!d) return wrap.replaceChildren();
    scale = Math.max(0.1, Math.min((wrap.clientWidth - 48) / d.width, (wrap.clientHeight - 48) / d.height, 5));
    const grid = +byId('dzGrid').value, px = (v) => `${v * scale}px`;
    const stage = h('div', { class: `stage edit${grid && grid * scale > 4 ? ' grid' : ''}`, style: `width:${px(d.width)};height:${px(d.height)};${grid ? `background-size:${px(grid)} ${px(grid)}` : ''}`, onpointerdown: (e) => { if (e.target === stage || e.target.id === 'dzCanvas') select(null); } }, h('canvas', { id: 'dzCanvas' }));
    if (tried) {
      stage.className = 'stage trying';
      trying = touch.areas(stage, drawn, { x: 0, y: 0, k: scale, key: 'try', states: knobs });
      wrap.replaceChildren(stage);
      return frame();
    }
    if (!d.parts.some((p) => p.kit !== 'plate') && !d.areas.length) stage.append(h('div', { class: 'dzempty' }, h('b', {}, 'Put something on it'), 'Choose a switch, a knob or a light at the right.'));
    const showAreas = byId('dzAreas').checked;
    for (const [list, area] of [[d.parts, false], [d.areas, true]]) {
      list.forEach((p, i) => {
        if (area && !showAreas && !sel.includes(p)) return;
        const now = () => (area ? filled.areas : filled.parts)[i], r = now();
        const el = h('div', { class: `dzbox${area ? ' area' : ''}${sel.includes(p) ? ' sel' : ''}`, title: nameOf(p), style: `left:${px(r.x)};top:${px(r.y)};width:${px(r.w)};height:${px(r.h)}`, onpointerdown: (e) => drag(e, p) });
        if (sel.length === 1 && sel[0] === p) {
          el.append(h('div', { class: 'handle', onpointerdown: (e) => drag(e, p, 'size') }));
          if (p.type === 'path') r.points.forEach(([x, y], n) => el.append(h('div', { class: 'dot', title: 'Drag this corner', style: `left:${x * 100}%;top:${y * 100}%`, onpointerdown: (e) => drag(e, p, 'point', n) })));
          if (p.pivot || p.bind?.rotate) { const [x, y] = C.pivotOf(r); el.append(h('div', { class: 'pivot', title: 'It turns around this point: drag it', style: `left:${px(x - r.x)};top:${px(y - r.y)}`, onpointerdown: (e) => drag(e, p, 'pivot') })); }
          if (p.type === 'choose') r.positions.forEach((q, n) => { if (p.tap === 'next' || p.tap === 'updown') return; el.append(h('div', { class: 'spot', title: 'A tap near here chooses this position: drag it', style: `left:${px((q.x ?? r.x + r.w / 2) - r.x)};top:${px((q.y ?? r.y + r.h / 2) - r.y)}`, onpointerdown: (e) => drag(e, p, 'spot', n) }, q.name || short(q.value))); });
        }
        stage.append(el);
        if (!area) boxes.push({ el, filled: now });
      });
    }
    wrap.replaceChildren(stage);
    frame();
  }
  // ---- trying it ----
  // The mouse is a finger on a screen (touch.js, as in the browser). Live: it works the cockpit. Demo: the values
  // under the drawing change as they would.
  const knobs = new Map();
  const touch = CockpitTouch.create({ raw: (f) => values.get(f, 0), id: () => 'editor', send: (m) => {
    const events = m.type === 'press' ? m.events ?? [m.event] : m.type === 'hold' ? m.down : heldUp.get(m.id) ?? [];
    if (m.type === 'hold') heldUp.set(m.id, m.up);
    note(events.length ? `${dataMode === 'demo' ? 'Demo, it would send' : 'Sent'}: ${events.join(', ')}` : '', true);
    if (dataMode === 'demo') events.forEach(pretend); else send(m);
  } });
  const heldUp = new Map(); // what is held -> what is sent when it is let go
  /// Demo: the values an event would change. A switch of ours tells which position it asked for; else the control itself.
  function pretend(event) {
    const e = CockpitEvents.parse(event);
    if (!e) return;
    if (e.kind === 'B' || e.kind === 'L') { const k = `[${e.kind}:${e.name}]`, now = tests[k] ?? 0; tests[k] = e.op === 'toggle' ? (now ? 0 : 1) : e.op === 'add' ? now + e.value : e.value; }
    for (const a of drawn.areas) {
      const at = a.type === 'choose' ? a.positions?.find((p) => p.events?.includes(event))?.value : a.type === 'slide' ? a.events?.map((x) => placed(x, event)).find((x) => x !== null) : undefined;
      if (at !== undefined && a.value) reach(a.value, at);
    }
    // And what the common ones are known to do: K:GEAR_SET:1, K:AP_MASTER.
    for (const v of cockpit.common) {
      const k = `[${v.name}, ${v.unit}]`, at = v.set === event ? (tests[k] ? 0 : 1) : placed(v.set ?? '', event);
      if (at !== null) tests[k] = at / (v.scale ?? 1);
    }
    renderValues(true);
  }
  /// Sets the one value of the cockpit in this formula so that it gives v: for x, x * 163.83 and the like.
  function reach(formula, v) {
    const f = formulaOf(formula), keys = [...new Set((f?.refs ?? []).map((r) => r.key))];
    if (keys.length !== 1) return;
    const at = (x) => f.eval(() => x), a = at(0), b = at(1) - a;
    if (b && Math.abs(at(2) - a - 2 * b) < 1e-6) tests[keys[0]] = (v - a) / b;
  }
  /// The number an event has in the place of {}, or null when it is another event.
  function placed(template, event) {
    const [before, after] = template.split('{}');
    if (after === undefined || event.length <= before.length + after.length || !event.startsWith(before) || !event.endsWith(after)) return null;
    const v = Number(event.slice(before.length, event.length - after.length));
    return Number.isFinite(v) ? v : null;
  }
  function stopTrying() { trying?.stop(); trying = null; touch.clear(); }
  function tryIt(yes) {
    if (!d || yes === !!trying) return;
    if (yes) { sel = []; trying = { lit: [], stop() {} }; loadCockpit(); } else stopTrying();
    note(!yes ? '' : dataMode === 'demo' ? 'Touch it with the mouse. This is a demo: nothing goes to the sim. With Live data it works your cockpit.' : 'Touch it with the mouse: it works your cockpit now, like a screen.', true);
    render();
  }

  // Drags a part (all the selected ones), its size, a corner, the point it turns around, or a position's place.
  function drag(e, p, what = 'move', n = 0) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    document.activeElement?.blur?.(); // what was typed counts
    if (![...d.parts, ...d.areas].includes(p)) return;
    if (!sel.includes(p) || e.shiftKey || e.ctrlKey) { select(p, e.shiftKey || e.ctrlKey); if (!sel.includes(p)) return; }
    const x0 = e.clientX, y0 = e.clientY, r = (isArea(p) ? filled.areas : filled.parts)[(isArea(p) ? d.areas : d.parts).indexOf(p)];
    const from = sel.map((q) => ({ q, was: clone(q) })), at0 = C.pivotOf(r), spot0 = what === 'spot' ? [r.positions[n].x ?? r.x + r.w / 2, r.positions[n].y ?? r.y + r.h / 2] : null, point0 = what === 'point' ? r.points[n] : null;
    // A turned part: corners and sizes follow its own directions.
    const turn = what === 'size' || what === 'point' || what === 'pivot' ? -(((r.rotate || 0) + (r.bind?.rotate?.v ? Number(C.mapValue(r.bind.rotate.map, values.get(r.bind.rotate.v, 0), !!r.bind.rotate.step)) || 0 : 0)) * Math.PI) / 180 : 0;
    let moved = false;
    const onMove = (ev) => {
      const sx = (ev.clientX - x0) / scale, sy = (ev.clientY - y0) / scale;
      if (!moved && Math.hypot(sx, sy) * scale < 3) return;
      moved = true;
      const dx = sx * Math.cos(turn) - sy * Math.sin(turn), dy = sx * Math.sin(turn) + sy * Math.cos(turn);
      if (what === 'move') {
        // The first one snaps to the grid, the others keep their distance to it.
        const a = from.find((f) => f.q === p).was, mx = snap(+a.x + dx) - a.x || 0, my = snap(+a.y + dy) - a.y || 0;
        for (const { q, was } of from) {
          shift(q, mx, my, was);
        }
      } else if (what === 'size') { p.w = Math.max(1, snap(r.w + dx)); p.h = ev.shiftKey ? round((p.w * r.h) / r.w) : Math.max(1, snap(r.h + dy)); }
      else if (what === 'pivot') p.pivot = [snap(at0[0] + dx), snap(at0[1] + dy)];
      else if (what === 'spot') Object.assign(p.positions[n], { x: snap(spot0[0] + dx), y: snap(spot0[1] + dy) });
      else if (what === 'point') p.points = p.points.with(n, [Math.round((point0[0] + dx / r.w) * 1000) / 1000, Math.round((point0[1] + dy / r.h) * 1000) / 1000]);
      fillIn();
      renderStage();
    };
    dragging = true;
    const done = () => {
      dragging = false;
      removeEventListener('pointermove', onMove);
      removeEventListener('pointerup', done);
      removeEventListener('pointercancel', done);
      if (moved) edited(); else catchUp();
    };
    addEventListener('pointermove', onMove);
    addEventListener('pointerup', done);
    addEventListener('pointercancel', done);
  }
  const round = (v) => Math.round(v * 10) / 10;
  /// Moves a part from where it was, and with it the point it turns around and the places of its positions.
  function shift(p, dx, dy, was = clone(p)) {
    const by = (v, n) => (typeof v === 'number' ? round(v + n) : v);
    p.x = by(was.x, dx);
    p.y = by(was.y, dy);
    if (Array.isArray(was.pivot)) p.pivot = [by(was.pivot[0], dx), by(was.pivot[1], dy)];
    (was.positions ?? []).forEach((q, i) => { if (q.x !== undefined) p.positions[i].x = by(q.x, dx); if (q.y !== undefined) p.positions[i].y = by(q.y, dy); });
  }

  // Under the drawing: the values of the cockpit the component follows, and in Demo a box to try others.
  let valuesDrawn = '';
  function renderValues(again = false) {
    const list = d ? cockpitValues(C.formulas(drawn)) : [], key = JSON.stringify([list, dataMode]);
    if (key === valuesDrawn && !again) return;
    valuesDrawn = key;
    byId('dzFollows').hidden = !list.length;
    byId('dzFollows').firstElementChild.textContent = `Values of the cockpit it follows (${list.length})`;
    byId('dzValues').replaceChildren(h('div', { class: 'hint' }, dataMode === 'demo' ? 'Demo: type what the cockpit would say, and see what it does.' : 'What the cockpit says now.'),
      ...list.map(({ key: k, formula }) => h('div', { class: 'row tight' }, h('code', {}, formula), dataMode === 'demo'
        ? [0, 1].map((v) => h('button', { type: 'button', class: 'icon', onclick: (e) => { tests[k] = v; e.target.parentElement.querySelector('input').value = v; } }, v)).concat(h('input', { type: 'number', step: 'any', value: tests[k] ?? (k[0] === '[' ? 0 : ''), placeholder: 'moves', oninput: (e) => { if (e.target.value === '') delete tests[k]; else tests[k] = +e.target.value || 0; } })) : live(formula))));
  }

  // ---- the form on the right ----
  function renderForm() {
    const box = byId('dzForm');
    if (side === 'part' && !sel.length) side = 'whole';
    if (d) renderReady();
    for (const b of document.querySelectorAll('#dzSide button')) { b.classList.toggle('on', b.dataset.side === side); b.disabled = !d || (b.dataset.side === 'part' && !sel.length); }
    byId('dzAdd').hidden = side !== 'add';
    const one = sel[0], about = !d || side === 'add' ? '' : JSON.stringify([d.id, side, side === 'part' && sel.map((p) => [p.type, (isArea(p) ? d.areas : d.parts).indexOf(p)])]);
    const list = !about ? [] : side === 'whole' ? componentForm() : sel.length > 1 ? [h('h2', {}, `${sel.length} selected`), h('div', { class: 'hint' }, 'Drag them together, or use the arrow keys.'), partButtons()] : partForm(one).flat().filter(Boolean);
    if (about === formAbout) patchKids(box, list); else box.replaceChildren(...list);
    formAbout = about;
  }
  let formAbout = '';       // what the form on the page is about
  const opened = new Set(); // the fields unfolded
  function componentForm() {
    const text = (k, name, max) => label(name, h('input', { value: d[k], maxlength: max, onchange: (e) => { d[k] = e.target.value.trim() || d[k]; edited(); } }));
    const came = readyMade[d.id];
    const field = (f, i) => h('details', { class: 'grp', open: opened.has(f.id), ontoggle: (e) => { if (e.target.open) opened.add(f.id); else opened.delete(f.id); } }, h('summary', {}, f.name, h('small', {}, ` $${f.id}`)),
      label('Name', h('input', { value: f.name, onchange: (e) => { f.name = e.target.value; edited(); } })),
      label('Short name', h('input', { value: f.id, spellcheck: 'false', onchange: (e) => renameField(f, e.target.value.trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_')) })),
      label('Kind', pickInput(f.kind, [['text', 'Text'], ['number', 'Number'], ['control', 'Control in the cockpit'], ['value', 'Value'], ['event', 'Event'], ['color', 'Colour']], (v) => { f.kind = v; edited(); })),
      label('Normally', fieldInput(f, f.value, (v) => { f.value = String(v ?? ''); edited(); }, fillAll)),
      h('button', { class: 'small danger', onclick: () => { d.fields.splice(i, 1); edited(); } }, 'Remove'));
    return [h('h2', {}, 'Component'), text('name', 'Name', 80), text('group', 'Listed under', 40),
      label('Size', h('span', { class: 'row tight' }, numInput(d.width, (v) => { resize(+v, d.height); edited(); }), '×', numInput(d.height, (v) => { resize(d.width, +v); edited(); }))),
      came ? h('div', { class: 'hint' }, 'This one came with CockpitCast. Change it as you like: you can always put it back as it came.', came === 'changed' ? h('div', { class: 'row', style: 'margin-top:6px' }, armed(h('button', { class: 'small' }, 'Put it back as it came'), 'Click again: your changes to it go', () => { if (send({ type: 'restoreComponents', ids: [d.id] })) replaced = d.id; else note(AWAY); })) : null) : null,
      h('div', { class: 'row', style: 'margin-top:10px' }, h('button', { onclick: copy }, 'Duplicate'), h('button', { title: 'A file with this component and its pictures, to give to other people', onclick: () => (dirty ? note('Save it first.') : download({ components: [d.id] }, d.id)) }, 'Export'), armed(h('button', { class: 'danger' }, 'Delete'), 'Click again to delete', removeWhole)),
      h('h2', {}, 'Settings'), h('div', { class: 'hint' }, 'What can be different each time it is used: its name, the switch it works, a colour. What stands here is what it starts with.'),
      ...d.fields.map(field), h('div', { class: 'hint' }, 'For your own: write $ and the short name wherever the setting goes, also inside a longer text ($label).'), h('button', { class: 'small', onclick: () => { let n = 1; while (d.fields.some((f) => f.id === `field${n}`)) n++; opened.add(`field${n}`); d.fields.push({ id: `field${n}`, name: `Setting ${n}`, kind: 'text', value: '' }); edited(); } }, '+ Add a setting')].filter(Boolean);
  }
  function renameField(f, id) {
    if (!/^[a-z][a-z0-9_]*$/.test(id) || id.length > 32 || d.fields.some((x) => x !== f && x.id === id)) { note('A short name starts with a letter and is used once.'); return renderForm(); }
    // Everywhere it is used too: in parts, touch areas and the fields after it. A control on this component has fields of
    // its own: where one of them has the same short name, that one is meant.
    const old = new RegExp(`\\$(?:\\{${f.id}\\}|${f.id}(?![a-z0-9_]))`, 'gi');
    const walk = (v) => (typeof v === 'string' ? v.replace(old, `\${${id}}`) : Array.isArray(v) ? v.map(walk) : v?.type === 'group' ? inside(v) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)])) : v);
    const fields = (list) => { const own = list.findIndex((x) => x.id === f.id); return list.map((x, i) => (own >= 0 && i > own ? x : { ...x, value: walk(x.value) })); };
    const inside = (g) => ({ ...g, fields: fields(g.fields), ...(g.fields.some((x) => x.id === f.id) ? {} : { parts: walk(g.parts), areas: walk(g.areas) }) });
    const at = d.fields.indexOf(f), now = { ...d, parts: walk(d.parts), areas: walk(d.areas), fields: d.fields.map((x, i) => (i === at ? { ...x, id } : i > at ? { ...x, value: walk(x.value) } : x)) };
    if (textOf(C.fill(now)) !== textOf(C.fill(d))) { note(`"${id}" has another meaning in this component: take another short name.`); return renderForm(); }
    opened.add(id);
    d = now;
    sel = [];
    edited();
  }
  /// The input for a field of this kind. fill: what a formula in it is with the fields filled in.
  function fieldInput(f, v, set, fill) {
    if (f.kind === 'number') return numInput(v, set);
    if (f.kind === 'color') return colorInput(v, set);
    if (f.kind === 'control') return controlInput(v, set, fill);
    if (f.kind === 'value') return valueInput(v, set, fill);
    if (f.kind === 'event') return eventInput(v, set, { fill });
    return h('input', { value: v ?? '', onchange: (e) => set(e.target.value) });
  }
  /// A button that acts on the second click, within 3 s. (Drawn again for something else, it starts from the first.)
  const armed = (b, text, action) => {
    const was = b.textContent, off = (e) => { if (e.dataset.sure) { delete e.dataset.sure; e.classList.remove('armed'); e.textContent = was; } };
    b.handlers = { onclick: ({ currentTarget: e }) => {
      if (e.dataset.sure) { off(e); return action(); }
      e.dataset.sure = '1';
      e.classList.add('armed');
      e.textContent = text;
      setTimeout(() => off(e), 3000);
    } };
    b.onclick = b.handlers.onclick;
    return b;
  };
  const fieldRow = (f, input) => { const l = label(f.name, input); l.dataset.field = f.id; return l; };
  const fillWith = (c, given, outside) => { const values = C.valuesOf(c, given, outside); return (s) => C.fillFormula(s, values); };
  const fillAll = (s) => fillWith(d)(s);
  function partForm(p) {
    const set = (k) => (v) => { if (v === undefined || (Array.isArray(v) && !v.length && !['events', 'inc', 'dec', 'positions'].includes(k))) delete p[k]; else p[k] = v; edited(); };
    const input = ([k, name, kind, extra]) => {
      const v = p[k];
      if (kind === 'num') return label(name, numInput(v, set(k), extra));
      if (kind === 'color') return label(name, colorInput(v, set(k)));
      if (kind === 'pick') return label(name, pickInput(v, extra, set(k)));
      if (kind === 'check') return label(name, h('span', {}, h('input', { type: 'checkbox', checked: v ?? extra, onchange: (e) => set(k)(e.target.checked) })));
      if (kind === 'value') return label(name, valueInput(v, set(k), fillAll));
      if (kind === 'events') return label(name, eventsInput(v, set(k), fillAll));
      if (kind === 'names') return label(name, tableRows(v ?? [], set(k), (w, put) => h('input', { value: w, onchange: (e) => put(e.target.value) }), (rows) => [(+rows.at(-1)?.[0] || 0) + (rows.length ? 1 : 0), 'WORD']));
      if (kind === 'points') return label(name, h('span', { class: 'col' }, pickInput('', [['', 'Drag the corners, or take one'], ...Object.keys(SHAPES).map((n) => [n, n])], (n) => { if (n) set(k)(SHAPES[n]); }),
        h('span', { class: 'row tight' }, h('button', { class: 'small', onclick: () => { const q = p.points, a = q.at(-1) ?? [0, 0], b = q[0] ?? [1, 1]; set(k)([...q, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]]); } }, '+ Corner'), p.points.length > 2 ? h('button', { class: 'small', onclick: () => set(k)(p.points.slice(0, -1)) }, '− Corner') : null)));
      if (kind === 'asset') return label(name, h('button', { class: 'small', onclick: () => choosePicture((asset) => set(k)(asset)) }, 'Choose another…'));
      if (kind === 'positions') return positionsForm(p, set(k));
      return label(name, h('input', { value: v ?? '', placeholder: extra ?? '', onchange: (e) => set(k)(e.target.value || undefined) }));
    };
    const at = (k) => numInput(p[k], (v) => set(k)(v ?? 0)), where = [label('Position', h('span', { class: 'row tight' }, at('x'), at('y'))), label('Size', h('span', { class: 'row tight' }, at('w'), at('h')))];
    if (p.type === 'group') return [h('h2', {}, p.name || kindOf(p)),
      ...(p.fields.length ? p.fields.map((f) => fieldRow(f, fieldInput(f, f.value, (v, all) => { f.value = String(v ?? ''); if (f.kind === 'control') takeLearned(p, learned(p, f.id, all)); edited(); }, fillWith(p, {}, C.valuesOf(d))))) : [h('div', { class: 'hint' }, 'It has no settings.')]),
      h('h2', {}, 'Place'), ...where, partButtons(),
      h('div', { class: 'hint' }, 'To change how it looks or what a touch does: ', h('button', { class: 'small', title: 'It becomes parts and touch areas that you can change one by one. Its settings become what they are now.', onclick: () => breakUp(p) }, 'Take it apart'))];
    return [h('h2', {}, isArea(p) ? `Touch area: ${AREA_NAMES[p.type]}` : kindOf(p)),
      p.type === 'kit' && KIT.PARTS[p.kit].note ? h('div', { class: 'hint' }, KIT.PARTS[p.kit].note) : null,
      isArea(p) ? h('div', { class: 'hint' }, { press: 'A finger presses it. With "When let go" it acts while held, and lets go by itself if the screen is lost.', choose: 'A tap puts the control in a position.', turn: 'A drag turns it, like the knobs of a layout: up or right is right. A tap selects it.', slide: 'A drag moves it from where it is now.' }[p.type]) : null,
      label('Name', h('input', { value: p.name ?? '', placeholder: String(nameOf(p) ?? ''), onchange: (e) => set('name')(e.target.value.trim() || undefined) })),
      ...where,
      ...(p.type === 'kit' ? KIT.PARTS[p.kit].fields : FORMS[p.type]).map(input),
      ...(isArea(p) ? [] : [label('Turned by', numInput(p.rotate, set('rotate'), '0')), label('Opacity', numInput(p.opacity, set('opacity'), '1')), h('h2', {}, 'Follows a value'), ...bindForms(p)]),
      partButtons(),
      p.type === 'kit' ? h('div', { class: 'hint' }, 'Do you need another shape? ', h('button', { class: 'small', title: 'The part becomes shapes that you can change one by one. Settings it used ($name) become what they are now.', onclick: () => breakUp(p) }, 'Break it into shapes')) : null];
  }
  /// A ready-made part as the shapes it is made of, or a control as its parts and touch areas, for one's own design.
  function breakUp(p) {
    const i = d.parts.indexOf(p), f = filled.parts[i], own = (list) => JSON.parse(JSON.stringify(list.map((q) => C.resized(q, C.inGroup(f))))), areas = p.type === 'group' ? own(f.areas) : [];
    const parts = p.type === 'group' ? own(f.parts) : JSON.parse(JSON.stringify(C.simple(f))).map((q, n) => ({ ...q, name: `${nameOf(p)} ${n + 1}`.slice(0, 40) }));
    d.parts.splice(i, 1, ...parts);
    d.areas.push(...areas);
    sel = [...parts, ...areas];
    edited();
  }
  function bindForms(p) {
    const list = Object.entries(p.bind ?? {}), free = bindsOf(p).filter((k) => !p.bind?.[k]);
    const put = (k, b) => { p.bind = { ...p.bind, [k]: b }; if (!b) delete p.bind[k]; if (!Object.keys(p.bind).length) delete p.bind; edited(); };
    return [...list.map(([k, b]) => h('div', { class: 'dzbind' },
      h('div', { class: 'row' }, h('b', {}, BINDS[k][0]), h('span', { style: 'flex:1' }), h('button', { class: 'icon', title: 'Remove', onclick: () => put(k, null) }, '×')),
      valueInput(b.v, (v) => put(k, { ...b, v: v ?? '0' }), fillAll),
      k === 'show' ? h('div', { class: 'hint' }, 'Hidden while this is 0. For example: [GEAR HANDLE POSITION, bool] == 1') : [
        h('div', { class: 'hint' }, `Value → ${BINDS[k][1]}`),
        tableRows(b.map ?? [], (rows) => put(k, { ...b, map: rows.length ? rows : undefined }), (v, set) => (COLOR_BINDS.includes(k) ? colorInput(v, set) : numInput(v, (x) => set(x ?? 0))), (rows) => [(+rows.at(-1)?.[0] || 0) + (rows.length ? 1 : 0), rows.at(-1)?.[1] ?? BINDS[k][2][0][1]]),
        COLOR_BINDS.includes(k) ? null : h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!b.step, onchange: (e) => put(k, { ...b, step: e.target.checked || undefined }) }), 'In steps: nothing between two rows')],
      k === 'reveal' && p.type !== 'arc' ? label('Fills from', pickInput(p.revealFrom, [['bottom', 'The bottom'], ['top', 'The top'], ['left', 'The left'], ['right', 'The right']], (v) => { p.revealFrom = v; edited(); })) : null)),
    free.length ? h('select', { onchange: (e) => { const k = e.target.value; if (k) put(k, { v: list[0]?.[1].v ?? '{ias}', ...(BINDS[k][2] ? { map: clone(BINDS[k][2]) } : {}) }); } }, h('option', { value: '' }, '+ Add…'), free.map((k) => h('option', { value: k }, BINDS[k][0]))) : null];
  }
  function positionsForm(p, set) {
    const list = p.positions, near = !['next', 'updown'].includes(p.tap);
    return h('div', {}, h('h2', {}, 'Positions'),
      h('button', { class: 'primary', style: 'width:100%', onclick: () => learnPositions(p) }, 'Find them in the cockpit…'),
      ...list.map((q, i) => h('details', { class: 'grp', open: true }, h('summary', {}, q.name || `Position ${i + 1}`, h('small', {}, ` ${q.value}`)),
        label('Name', h('input', { value: q.name ?? '', onchange: (e) => set(list.with(i, { ...q, name: e.target.value })) })),
        label('Value', numInput(q.value, (v) => set(list.with(i, { ...q, value: v ?? 0 })))),
        label('Sends', eventsInput(q.events, (v) => set(list.with(i, { ...q, events: v })), fillAll)),
        near ? label('Place', h('span', { class: 'row tight' }, numInput(q.x, (v) => set(list.with(i, { ...q, x: v }))), numInput(q.y, (v) => set(list.with(i, { ...q, y: v }))))) : null,
        h('button', { class: 'small danger', onclick: () => set(list.filter((_x, j) => j !== i)) }, 'Remove'))),
      h('button', { class: 'small', onclick: () => set(spread(p, [...list, { value: (+list.at(-1)?.value || 0) + (list.length ? 1 : 0), events: [] }])) }, '+ Add a position'));
  }
  /// Positions without a place get one: in a row along the longer side.
  function spread(p, list) {
    const n = list.length, tall = p.h >= p.w;
    return list.map((q, i) => (q.x !== undefined ? q : { ...q, x: round(+p.x + (tall ? p.w / 2 : (p.w * (i + 0.5)) / n)), y: round(+p.y + (tall ? (p.h * (n - i - 0.5)) / n : p.h / 2)) }));
  }
  function partButtons() {
    // In the middle of the component, all selected ones as they lie to each other.
    const middle = (at, len, whole) => () => {
      const known = sel.filter((p) => typeof p[at] === 'number' && typeof p[len] === 'number');
      if (!known.length) return;
      const low = Math.min(...known.map((p) => p[at])), high = Math.max(...known.map((p) => p[at] + p[len])), by = round((d[whole] - low - high) / 2);
      for (const p of known) shift(p, at === 'x' ? by : 0, at === 'y' ? by : 0);
      edited();
    };
    return h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { title: 'In the middle, left to right', onclick: middle('x', 'w', 'width') }, 'Middle ↔'), h('button', { title: 'In the middle, up and down', onclick: middle('y', 'h', 'height') }, 'Middle ↕'), h('button', { onclick: duplicate }, 'Duplicate'), h('button', { class: 'danger', onclick: remove }, 'Remove'));
  }
  function duplicate() {
    sel = sel.map((p) => { const c = clone(p); shift(c, 5, 5); (isArea(p) ? d.areas : d.parts).push(c); return c; });
    edited();
  }
  function remove() {
    d.parts = d.parts.filter((p) => !sel.includes(p));
    d.areas = d.areas.filter((p) => !sel.includes(p));
    sel = [];
    edited();
  }
  /// Puts a component of the library on this one, as a control that works: without its plate when there is one
  /// here (the name on the plate stays), beside what is there already.
  function addControl(c) {
    stopTrying();
    const from = clone(c), plate = d.parts.some((p) => p.kit === 'plate');
    const parts = !plate ? from.parts : from.parts.flatMap((p) => (p.kit !== 'plate' ? [p] : p.title ? [{ type: 'kit', kit: 'label', name: 'Name', x: p.x + 13, y: p.y + 5, w: p.w - 26, h: 18, text: p.title }] : []));
    const g = { type: 'group', name: c.name.slice(0, 40), ...room(c.width, c.height), w: c.width, h: c.height, width: c.width, height: c.height, fields: from.fields, parts, areas: from.areas };
    d.parts.push(g);
    sel = [g];
    side = 'part';
    edited();
    const f = g.fields.find((x) => x.kind === 'control');
    if (!f) return;
    find('control', (v, all) => {
      f.value = v;
      takeLearned(g, learned(g, f.id, all));
      // Its name goes with it, until the person writes another: the field is ready for that.
      const name = g.fields.find((x) => x.id === 'label');
      if (name) name.value = shortName(v);
      edited();
      const input = name && byId('dzForm').querySelector(`[data-field=${name.id}] input`);
      input?.focus();
      input?.select();
    }, `Which control does this work: ${c.name}?`);
  }
  /// What to write at a control, from its name: B:LIGHTING_BEACON_1 is BEACON.
  const shortName = (v) => v.replace(/^[BL]:/, '').replace(/^(LIGHTING|ELECTRICAL|AIRLINER|HANDLING|INSTRUMENT|LANDING_GEAR|XMLVAR|A\d+X?|\w{1,5}\d+NX?)_(?=[A-Z])/i, '').replace(/_\d+$/, '').replace(/_/g, ' ').trim().toUpperCase().slice(0, 24);
  /// The first free place for something this large, under the name on the plate; the component grows when it is full.
  function room(w, hh) {
    const top = d.parts.some((p) => p.kit === 'plate' && p.title) ? 26 : 5, M = 5;
    const taken = [...filled.parts.filter((p) => p.kit !== 'plate'), ...filled.areas];
    if (!taken.length) resize(Math.max(d.width, w + 2 * M), Math.max(d.height, top + hh + M));
    for (let y = top; y + hh <= d.height - M; y += 5) for (let x = M; x + w <= d.width - M; x += 5) if (!taken.some((p) => x < p.x + p.w && x + w > p.x && y < p.y + p.h && y + hh > p.y)) return { x, y };
    const right = Math.max(...taken.map((p) => p.x + p.w)), below = Math.max(...taken.map((p) => p.y + p.h));
    // To the right or below: what stays larger on a usual screen (3:2).
    const beside = [Math.max(d.width, right + w + M), Math.max(d.height, top + hh + M)], under = [Math.max(d.width, w + 2 * M), below + hh + M], fits = ([a, b]) => Math.min(3 / a, 2 / b);
    if (fits(beside) >= fits(under)) { resize(...beside); return { x: right, y: top }; }
    resize(...under);
    return { x: M, y: below };
  }
  /// A control was found by moving it through all its positions: the settings that hold them ("Value when on") become
  /// what was seen, from the lowest to the highest.
  function learned(c, control, seen) {
    const area = c.areas.find((a) => a.type === 'choose' && a.value?.includes(`$${control}`)), all = [...(seen ?? [])].sort((a, b) => a - b);
    const own = (area?.positions ?? []).map((p) => c.fields.find((f) => p.value === `$${f.id}`));
    if (all.length < 2 || all.length !== own.length || own.some((f) => !f)) return {};
    return Object.fromEntries(own.sort((a, b) => a.value - b.value).map((f, i) => [f.id, short(all[i])]));
  }
  const takeLearned = (g, values) => { for (const f of g.fields) if (f.id in values) f.value = values[f.id]; };
  function add(p, area) {
    if (!d) return;
    stopTrying();
    p = { type: p.type, ...MID(), ...p };
    p.x = Math.max(0, Math.min(p.x, d.width - p.w));
    p.y = Math.max(0, Math.min(p.y, d.height - p.h));
    if (p.kit === 'plate') d.parts.unshift(p); else (area ? d.areas : d.parts).push(p);
    sel = [p];
    side = 'part';
    edited();
  }
  function choosePicture(done) {
    const input = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', onchange: async () => {
      const file = input.files[0];
      if (!file) return;
      note('');
      try {
        const { asset } = await api('/api/asset', file);
        const bmp = await createImageBitmap(file);
        done(asset, bmp.width, bmp.height);
      } catch (e) { note(`The picture was not added: ${e.message}`); }
    } });
    input.click();
  }

  // ---- finding a value, a control or an event ----
  let cockpit = { aircraft: null, controls: [], common: [] };
  let recorded = [];         // what moved in the cockpit while this window was open: { kind, name, key, value, was }
  let finding = null;        // { mode: 'value' | 'control' | 'event', done } or { learn: touch area }
  let findTimer = null;
  function find(mode, done, title = { value: 'Find a value', control: 'Find a control', event: 'Find what to send' }[mode]) {
    finding = { mode, done };
    openFind(title);
  }
  function openFind(title) {
    recorded = [];
    byId('findTitle').textContent = title;
    byId('findText').value = '';
    byId('find').classList.add('open');
    byId('findText').style.display = finding.learn ? 'none' : '';
    send({ type: 'recordControls', on: true });
    loadCockpit();
    clearInterval(findTimer);
    findTimer = setInterval(loadCockpit, 2000);
    renderFind();
    if (!finding.learn) byId('findText').focus();
  }
  function closeFind() {
    if (!finding) return;
    finding = null;
    clearInterval(findTimer);
    byId('find').classList.remove('open');
    send({ type: 'recordControls', on: false });
    setTimeout(catchUp);
  }
  /// What another window changed while a choice or a drag was under way.
  function catchUp() { if (d && !finding && !dragging && saving === null && textOf(lib.find((c) => c.id === d.id) ?? null) !== base) onComponents(lib, readyMade); }
  async function loadCockpit() {
    try { cockpit = await api('/api/cockpit-values'); cockpit.failed = null; } catch (e) { cockpit.failed = e.message; }
    if (finding) renderFind();
  }
  function onRecorded(m) {
    if (!finding) return;
    const old = recorded.find((r) => r.key === m.key);
    recorded = [{ ...m, all: [...new Set([...(old?.all ?? [m.was]), m.value])] }, ...recorded.filter((r) => r !== old)].slice(0, 30);
    renderFind();
  }
  /// Takes v; all: the positions it was seen in, when it was found by moving it.
  function use(v, all) { const { done } = finding; closeFind(); done(v, all); }
  /// LIGHTING_BEACON_1 as people read it.
  const plainName = (n) => { const s = n.replace(/_/g, ' ').trim().toLowerCase(); return s[0]?.toUpperCase() + s.slice(1); };
  let findDrawn = '';
  function renderFind() {
    if (finding.learn) return renderLearn();
    const { mode } = finding, typed = byId('findText').value.trim(), words = typed.toLowerCase().split(/\s+/).filter(Boolean);
    const hit = (...t) => { const s = t.join(' ').toLowerCase().replace(/_/g, ' '); return words.every((w) => s.includes(w.replace(/_/g, ' '))); };
    const key = JSON.stringify([mode, words, recorded, cockpit]);
    if (key === findDrawn && byId('findList').children.length) return;
    findDrawn = key;
    const common = new Map(cockpit.common.map((v) => [`[${v.name}, ${v.unit}]`, v]));
    const btn = (text, v) => h('button', { class: 'small', onclick: () => use(v) }, text);
    // What can be sent to a control or value: put in each position seen, switched over, or a number of one's own.
    const sends = (name, all) => {
      const own = h('input', { type: 'number', step: 'any', style: 'width:70px', placeholder: 'value', onclick: (e) => e.stopPropagation() });
      return h('span', { class: 'row tight' }, all.map((v) => btn(`Set to ${short(v)}`, `${name}:${short(v)}`)), btn('Switch over', `${name}:!`), own, h('button', { class: 'small', onclick: () => { if (own.value !== '') use(`${name}:${+own.value}`); } }, 'Set'));
    };
    const row = (title, sub, now, v, extra, all) => h('div', { class: `findrow${v ? ' click' : ''}`, onclick: v ? () => use(v, all) : null }, h('div', {}, h('b', {}, title), h('small', {}, sub)), h('span', { class: 'live' }, now ?? ''), extra);
    const control = (name, now, all) => (mode === 'event' ? row(plainName(name), name, now, null, sends(`B:${name}`, all)) : row(plainName(name), name, now, mode === 'value' ? `[B:${name}]` : `B:${name}`, null, all));
    const value = (v, now, all = []) => {
      const formula = `[${v.name}, ${v.unit}]`;
      if (mode === 'value') return row(v.label, `${v.name}, ${v.unit}`, now, formula);
      if (mode === 'control' || !v.set) return null;
      const each = v.set.endsWith(':{}') ? [...(all.length ? all : v.on ? [0, 1] : []).map((x) => btn(`Set to ${short(x)}`, v.set.replace('{}', short(x)))), btn('Set to the position ({})', v.set)] : [btn('Send', v.set)];
      return row(v.label, v.scale ? `${v.set} (${v.unit} × ${v.scale})` : v.set, now, null, h('span', { class: 'row tight' }, each));
    };
    const section = (title, list) => { list = list.filter(Boolean); return list.length ? [h('h2', {}, title), ...list.slice(0, 400)] : []; };
    const moved = recorded.map((r) => { const now = r.all.map(short).join(' → '); return r.kind === 'control' ? control(r.name, now, r.all) : common.has(r.key) ? value(common.get(r.key), now, r.all) : null; });
    byId('findList').replaceChildren(
      h('div', { class: 'findnow' }, ...(cockpit.aircraft || cockpit.controls.length || recorded.length ? [h('b', {}, 'Move it in the cockpit now. '), 'What moves comes up here: click it. Move a switch through all its positions.'] : [h('b', {}, 'No flight is loaded. '), 'With a flight you can move the control in the cockpit, and it comes up here. You can close this and choose it later.']), ...(moved.some(Boolean) ? [h('div', { class: 'findgap' }), ...moved.filter(Boolean)] : [])),
      ...(cockpit.failed ? [h('div', { class: 'hint' }, `The list of the cockpit did not come: ${cockpit.failed}`)] : []),
      ...section(cockpit.aircraft ? `Controls of the ${cockpit.aircraft}` : 'Controls of the aircraft', cockpit.controls.filter((c) => hit(c.name)).map((c) => control(c.name, c.value === null ? '' : short(c.value), c.value === null ? [] : [c.value]))),
      ...(mode === 'control' ? [] : section('Common to all aircraft', cockpit.common.filter((v) => hit(v.label, v.name, v.group)).map((v) => value(v)))),
      ...(mode === 'event' ? section('Keys of cockpit displays, and autopilot keys', Object.entries(window.COCKPIT_EVENTS || {}).flatMap(([n, list]) => list.filter((e) => hit(n, e)).map((e) => row(e, n, '', e)))) : []),
      ...section('What you typed', [typed && (mode === 'event' ? goodEvent(typed) : mode === 'control' ? /^[BL]:[^:[\]]+$/i.test(typed) : !!formulaOf(typed)) ? row(typed, mode === 'event' ? 'Send exactly this' : 'Use exactly this', '', typed) : null]),
      h('div', { class: 'hint' }, `Is it not here? Type its name above, for example ${{ event: 'L:MY_SWITCH:1', control: 'L:MY_SWITCH', value: '[L:MY_SWITCH] or [LIGHT NAV, bool]' }[mode]}. The guide of an add-on often has a list.`));
  }
  // The positions of a touch area, by moving the switch through all of them.
  function learnPositions(p) {
    finding = { learn: p };
    findDrawn = '';
    openFind('Find the positions');
  }
  function renderLearn() {
    const pick = (r) => {
      const p = finding.learn, isControl = r.kind === 'control', set = isControl ? `B:${r.name}:{}` : cockpit.common.find((v) => `[${v.name}, ${v.unit}]` === r.key)?.set;
      const all = [...r.all].sort((a, b) => a - b);
      closeFind();
      p.value = r.key;
      p.positions = spread(p, all.map((value) => ({ name: '', value: +short(value), events: set?.endsWith(':{}') ? [set.replace('{}', short(value))] : [] })));
      edited();
    };
    byId('findList').replaceChildren(h('div', { class: 'findnow' }, h('b', {}, 'Move the switch in the cockpit through all its positions. '), 'Then choose it here.'),
      ...recorded.map((r) => h('div', { class: 'findrow click', onclick: () => pick(r) }, h('div', {}, h('b', {}, r.kind === 'control' ? plainName(r.name) : r.name), h('small', {}, r.kind === 'control' ? r.name : r.key)), h('span', { class: 'live' }, [...r.all].sort((a, b) => a - b).map(short).join(', ')), h('span', { class: 'muted' }, `${r.all.length} positions`))),
      ...(cockpit.failed ? [h('div', { class: 'hint' }, cockpit.failed)] : []));
  }

  // ---- files ----
  async function download(body, name) {
    try {
      const file = await api('/api/export', body);
      const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(file)], { type: 'application/json' })), download: `${name}.cockpitcast.json` });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    } catch (e) { say(`Not exported: ${e.message}`); }
  }
  function upload() {
    const input = h('input', { type: 'file', accept: '.json,application/json', onchange: async () => {
      if (!input.files[0]) return;
      try {
        const got = await api('/api/import', input.files[0]);
        if (got.components.length && document.body.dataset.tab === 'components' && !dirty) { waitFor = got.components[0]; onComponents(lib, readyMade); }
        say(`Imported: ${[[got.components.length, 'component'], [got.layouts.length, 'layout']].filter(([n]) => n).map(([n, w]) => `${n} ${w}${n > 1 ? 's' : ''}`).join(' and ')}.${got.missing ? ` ${got.missing === 1 ? 'One picture was' : `${got.missing} pictures were`} not in the file.` : ''}`);
      } catch (e) { say(`Not imported: ${e.message}`); }
    } });
    input.click();
  }
  const say = (t) => (document.body.dataset.tab === 'components' ? note(t) : showErr(t));

  // ---- what the Layouts section uses ----
  const filledIn = new Map(); // component and values, as text -> filled in
  function layoutsChanged() { filledIn.clear(); window.dispatchEvent(new Event('componentschanged')); }
  /// A layout's component, filled in for drawing; null when there is no such component.
  function defOf(options, theme) {
    const key = JSON.stringify([options, theme]);
    if (!filledIn.has(key)) { if (filledIn.size > 500) filledIn.clear(); const c = lib.find((x) => x.id === options?.component); filledIn.set(key, c ? C.resolve(c, options.values, theme) : null); }
    return filledIn.get(key);
  }
  function drawItem(ctx, w, hh, options, dpr, theme) {
    const def = defOf(options, theme);
    if (def) C.draw(ctx, w, hh, def, values, { picture, dpr });
    else C.drawMissing(ctx, w, hh, options?.component ?? '');
  }
  /// Shows the settings of a component on a layout in box. options(): what the layout says; set({ field: value, ... }).
  function layoutForm(box, options, set) {
    const c = lib.find((x) => x.id === options().component), put = (values) => { set(values); layoutForm(box, options, set); };
    if (!c) return patchKids(box, [h('div', { class: 'hint' }, 'This component is not here any more.')]);
    const { values } = options(), fill = fillWith(c, values);
    patchKids(box, [...c.fields.map((f) => label(f.name, fieldInput(f, values?.[f.id] ?? f.value, (v, all) => put({ [f.id]: v === undefined ? '' : String(v), ...(f.kind === 'control' ? learned(c, f.id, all) : {}) }), fill))),
      h('div', { class: 'live bad', 'data-wrong': JSON.stringify(C.formulas(defOf(options()))) }),
      h('div', { class: 'row', style: 'margin-top:8px' }, h('button', { title: 'Changes it everywhere it is used', onclick: () => { setTab('components'); open(c.id); } }, 'Change how it is built…'))]);
    askForValues();
    showNow();
  }

  // ---- the values this window asks the host for ----
  let asked = null, wantedBy = () => [];
  function askForValues(force = false) {
    const list = [...new Set([...(d && document.body.dataset.tab === 'components' ? C.formulas(drawn) : []), ...wantedBy().flatMap(({ options, theme: t }) => C.formulas(defOf(options, t))), ...[...document.querySelectorAll('[data-now]')].map((e) => e.dataset.now).filter(Boolean)])].sort();
    const text = JSON.stringify(list);
    if (text === asked && !force) return;
    asked = text;
    send({ type: 'subscribeData', maxHz: 30, vars: list });
  }
  function onErrors(e) { errors = e; renderProblems(); showNow(); }

  // ---- wiring ----
  const on = (id, f) => { byId(id).onclick = f; };
  on('dzNew', () => create({ id: freeId('my-panel'), name: 'My panel', group: '', width: 320, height: 200, fields: [], parts: [{ type: 'kit', kit: 'plate', x: 0, y: 0, w: 320, h: 200, title: 'MY PANEL', screws: true }], areas: [] }));
  const copy = () => create({ ...JSON.parse(textOf(d)), id: freeId(`${d.id}-copy`), name: `${d.name} (copy)`.slice(0, 80), group: '' });
  const removeWhole = () => { if (send({ type: 'deleteComponent', id: d.id })) replaced = d.id; else note(AWAY); };
  on('dzBack', () => open(null));
  on('dzImport', upload);
  on('dzSave', save);
  byId('dzSearch').oninput = renderLibrary;
  byId('dzPut').onchange = (e) => { const v = e.target.value; e.target.value = ''; if (v && d) put(v === '+' ? '' : v); };
  for (const b of document.querySelectorAll('#dzTry button')) b.onclick = () => tryIt(b.dataset.try === '1');
  on('dzRevert', () => { load(d.id); note(''); });
  on('dzUndo', () => step(undo, redo));
  on('dzRedo', () => step(redo, undo));
  on('findClose', closeFind);
  byId('find').onpointerdown = (e) => { if (e.target === byId('find')) closeFind(); };
  byId('findText').oninput = () => { if (finding) renderFind(); };
  byId('dzGrid').onchange = byId('dzAreas').onchange = () => renderStage();
  // The ready-made parts, drawn as they are; then the plain shapes for one's own designs.
  byId('dzAddKit').append(...[...new Set(Object.values(KIT.PARTS).map((k) => k.group))].flatMap((g) => [h('div', { class: 'dzgroup' }, g), h('div', { class: 'kit' }, Object.entries(KIT.PARTS).filter(([, k]) => k.group === g).map(([kit, k]) => {
    const cv = h('canvas', { width: 104, height: 72 }), part = { type: 'kit', kit, w: k.w, h: k.h, ...structuredClone(k.set ?? {}) };
    C.draw(cv.getContext('2d'), 104, 72, C.resolve({ width: k.w + 8, height: k.h + 8, parts: [{ ...part, x: 4, y: 4 }] }), { get: (f) => formulaOf(f)?.eval(() => 50) ?? 0 });
    return h('button', { title: k.note, onclick: () => d && add({ ...part, ...(kit === 'plate' ? { x: 0, y: 0, w: d.width, h: d.height } : {}) }, false) }, cv, h('span', {}, k.name));
  }))]));
  byId('dzTheme').append(...Object.entries(KIT.THEMES).map(([k, t]) => h('option', { value: k }, t.name)));
  byId('dzTheme').onchange = (e) => { theme = e.target.value; fillIn(); render(); };
  byId('dzAddParts').append(...Object.entries(ADD_PARTS).map(([n, make]) => h('button', { onclick: () => d && add(make(), false) }, n)), h('button', { onclick: () => d && choosePicture((asset, w, hh) => { const k = Math.min(1, (d.width * 0.8) / w, (d.height * 0.8) / hh); add({ type: 'image', w: round(w * k), h: round(hh * k), asset }, false); }) }, 'Picture…'));
  byId('dzAddAreas').append(...Object.entries(ADD_AREAS).map(([n, make]) => h('button', { onclick: () => d && add(make(), true) }, n)));
  for (const b of document.querySelectorAll('#dzSide button')) b.onclick = () => { side = b.dataset.side; renderForm(); };
  // The drawing fills its place, whatever that is.
  new ResizeObserver(() => { if (document.body.dataset.tab === 'components') renderStage(); }).observe(byId('dzStage'));
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && finding) return closeFind();
    if (document.body.dataset.tab !== 'components' || finding || !d) return;
    const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (ctrl && k === 's') { e.preventDefault(); document.activeElement?.blur?.(); return save(); }
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
    if (trying) { if (e.key === 'Escape') tryIt(false); return; }
    const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (ctrl && k === 'z' && !e.shiftKey) step(undo, redo);
    else if (ctrl && (k === 'y' || k === 'z')) step(redo, undo);
    else if (ctrl && k === 'd' && sel.length) duplicate();
    else if (e.key === 'Escape') select(null);
    else if ((e.key === 'Delete' || e.key === 'Backspace') && sel.length) remove();
    else if (arrows && sel.length) {
      const by = e.shiftKey ? 1 : +byId('dzGrid').value || 1;
      for (const p of sel) shift(p, arrows[0] * by, arrows[1] * by);
      edited();
    } else return;
    e.preventDefault();
  });

  return {
    onComponents, onSaved, onError, onErrors, onRecorded, open, bar: renderBar, frame, askForValues, defOf, drawItem, layoutForm, download, upload,
    list: () => lib,
    get dirty() { return dirty; },
    /// Which components the layouts shown now have: () => [{ options, theme }].
    set shown(f) { wantedBy = f; },
    /// The Components section comes up, or Live / Demo changed.
    shownNow() { askForValues(); render(); },
    connected() { asked = null; send({ type: 'subscribeComponents' }); askForValues(true); if (finding) send({ type: 'recordControls', on: true }); },
    note,
  };
})();
