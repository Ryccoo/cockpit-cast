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
  // What somebody types now and no form has taken yet: a form is made again after that, not under it.
  let typing = null;
  document.addEventListener('input', (e) => { typing = e.target; }, true);
  for (const type of ['change', 'focusout']) document.addEventListener(type, (e) => { if (e.target === typing) typing = null; }, true);
  function afterTyping(render) { if (typing?.isConnected) typing.addEventListener('focusout', () => setTimeout(render), { once: true }); else render(); }
  const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const api = async (path, body) => {
    const r = await fetch(path, body === undefined ? {} : { method: 'POST', body: body instanceof Blob ? body : JSON.stringify(body) }).catch(() => { throw new Error('CockpitCast does not answer'); });
    if (r.status === 403) throw new Error('this works only on the sim PC');
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    return j;
  };
  const picture = C.pictures();
  const short = (v) => String(+(+v).toFixed(3));
  /// $name or ${name}, where a part or an event uses this setting.
  const uses = (id, flags = 'i') => new RegExp(`\\$(?:\\{${id}\\}|${id}(?![a-z0-9_]))`, flags);
  /// The plate it is looked at on: its own, else the first of those a layout can give it.
  const theme = () => d?.theme ?? 'graphite';
  /// Something to click that is more than a button: the keyboard reaches it too.
  const clickable = (f) => ({ tabindex: 0, role: 'button', onclick: f, onkeydown: (e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); f(e); } } });

  // ---- state ----
  let lib = [];              // every component, from the host
  let readyMade = {};        // those that came with CockpitCast: id -> 'same', 'changed' or 'deleted' here
  let d = null;              // the one being edited (a copy)
  let filled = null;         // d with its fields filled in: the same parts as d has
  let drawn = null;          // that as it is drawn: ready-made parts turned into simple ones
  let base = '';             // the host's copy it was made from, as text: another window may change it meanwhile
  let origin = null;         // that copy itself
  let fresh = false;         // a new one, not saved yet: the host does not know it
  let told = false;          // the person knows that another window changed it too
  let dirty = false, undo = [], redo = [], waitFor = null;
  let replaced = null;       // a component the host was asked to delete or put back: what comes then takes the place of d
  let dragging = false;
  let sel = [];              // the parts and touch areas selected (objects of d)
  let tests = {};            // Demo: a value of the cockpit -> the number typed in to try it
  let side = 'add';          // what the right side shows: 'add' | 'part' | 'whole'
  let trying = null;         // "Try it": { lit, stop }, the touch areas as a screen has them; null while it is edited
  let after = null;          // what to do once it is saved
  let savedNow = false;      // the bar says so, until the next change
  let errors = {};           // formula -> why it does not work (from the host)
  let problems = [], checkTimer = null;
  let loaded = { aircraft: null, controls: [], all: false }; // what is in the sim, from the host
  let where = { cockpit: C.cockpitOf() }; // the same, for what a component is in other aircraft
  let boxes = [];            // [{ el, item }]: the frames over the drawing
  let scale = 1;

  // ---- what can be added ----
  /// Where something new goes: what belongs on a round gauge lies over it, the rest at a free place, if there is one.
  function newPlace(p) {
    const body = [...d.parts].reverse().find((q) => q.kit === 'face'), round = body && (['dial', 'needle'].includes(p.kit) || ['scale', 'arc'].includes(p.type));
    if (round) return { x: body.x, y: body.y, w: body.w, h: body.h };
    const free = freePlace(p.w, p.h);
    if (free) return free;
    // (One beside the other, so that each can be seen.)
    let x = Math.round(d.width * 0.3), y = Math.round(d.height * 0.3);
    while ([...d.parts, ...d.areas].some((q) => q.x === x && q.y === y)) { x += 10; y += 10; }
    return { x, y };
  }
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
    Display: () => ({ type: 'display', ...size(160, 120), display: displayGroups()[0]?.[1][0] ?? 'pfd' }),
    Strip: () => ({ type: 'tape', ...size(60, 140), value: '{ias}', span: 100, major: 20, minor: 10, size: 14, color: '@white' }),
  };
  const ADD_AREAS = {
    'Press': () => ({ type: 'press', ...size(60), events: [] }),
    'Positions': () => ({ type: 'choose', ...size(100, 80), tap: 'nearest', positions: [] }),
    'Turn': () => ({ type: 'turn', ...size(70), inc: [], dec: [] }),
    'Slide': () => ({ type: 'slide', ...size(50, 120), min: 0, max: 100, step: 1, events: [] }),
  };
  const PART_NAMES = { display: 'Display', rect: 'Rectangle', ellipse: 'Circle', path: 'Shape', text: 'Text', image: 'Picture', arc: 'Arc', scale: 'Round scale', tape: 'Strip of numbers' };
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
    display: [['display', 'Display', 'display'], ['fit', 'Shape', 'pick', [['contain', 'Keep, show all'], ['cover', 'Keep, fill (cuts edges)'], ['fill', 'Stretch']]]],
    rect: [['radius', 'Round corners', 'num', '0'], ...LOOK],
    ellipse: LOOK,
    path: [['points', 'Shape', 'points'], ['closed', 'Closed', 'check', true], ...LOOK],
    text: [['text', 'Text', 'text', 'Use {} for the value'], ['value', 'Value', 'value'], ...TEXT, ['align', 'Side', 'pick', [['center', 'Middle'], ['left', 'Left'], ['right', 'Right']]], ['bold', 'Bold', 'check', true], ['font', 'Letters', 'pick', [['sans', 'Normal'], ['mono', 'Equal width']]], ['glow', 'Glow', 'num', '0'], ...NUMBERS],
    image: [['asset', 'Picture', 'asset'], ['fit', 'Shape', 'pick', [['contain', 'Keep'], ['fill', 'Stretch']]]],
    arc: [['from', 'From angle (0 is up)', 'num', '-120'], ['to', 'To angle', 'num', '120'], ['line', 'Width', 'num', '10'], ['color', 'Colour', 'color'], ['min', 'From angle stands for', 'num', '0'], ['max', 'To angle stands for', 'num', '100'], ['start', 'Drawn from value', 'num', 'all'], ['end', 'Drawn to value', 'num', 'all']],
    scale: [['from', 'From angle (0 is up)', 'num', '-120'], ['to', 'To angle', 'num', '120'], ['min', 'Lowest number', 'num', '0'], ['max', 'Highest number', 'num', '100'], ['major', 'A number each', 'num'], ['minor', 'A mark each', 'num'], ['labels', 'Numbers', 'pick', [['inside', 'Inside'], ['outside', 'Outside'], ['none', 'None']]], ...TEXT, ['line', 'Mark width', 'num', '3'], ['mark', 'Mark length', 'num', 'fits'], ...NUMBERS],
    tape: [['value', 'Value', 'value'], ['span', 'Shows at a time', 'num', '100'], ['major', 'A number each', 'num', '20'], ['minor', 'A mark each', 'num'], ['wrap', 'Starts again after', 'num', 'never'], ['min', 'Lowest number', 'num', 'none'], ['max', 'Highest number', 'num', 'none'], ['side', 'Marks', 'pick', [['start', 'Left or top'], ['end', 'Right or bottom']]], ...TEXT, ['line', 'Mark width', 'num', '2'], ...NUMBERS],
    press: [['events', 'When pressed', 'events'], ['release', 'When let go', 'events'], ['repeat', 'Held: again each (ms)', 'num', 'never']],
    choose: [['value', 'Position now', 'value'], ['tap', 'A tap goes to', 'pick', [['nearest', 'The nearest position'], ['next', 'The next position'], ['updown', 'Up or down one']]], ['cover', 'Under a cover: the first tap opens it', 'check'], ['positions', 'Positions', 'positions']],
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
  /// Says at an input what is wrong with what was typed there.
  function complain(input, text) {
    input.classList.add('wrong');
    const box = input.closest('label') ?? input.parentElement;
    box.querySelector(':scope > .complaint')?.remove();
    box.append(h('span', { class: 'complaint' }, text));
  }
  /// A number, or a $field: empty leaves it out, unless one is needed. least: no smaller than this.
  const numInput = (v, set, hint = '', { need = false, least = -Infinity } = {}) => h('input', { value: v ?? '', placeholder: hint, onchange: (e) => {
    const s = e.target.value.trim().replace(',', '.'), field = /\$/.test(s);
    if (s === '' ? need : !field && !Number.isFinite(Number(s))) return complain(e.target, 'Type a number, for example 1.');
    set(s === '' ? undefined : field ? s : Math.max(least, Number(s)));
  } });
  const colorInput = (v, set) => {
    const seen = KIT.color(v, theme()), hex = /^#[0-9a-f]{6}/i.test(seen ?? '') ? seen.slice(0, 7) : /^#[0-9a-f]{3}$/i.test(seen ?? '') ? `#${[...seen.slice(1)].map((c) => c + c).join('')}` : '#000000';
    const text = h('input', { value: v ?? '', class: v && !/\$/.test(v) && !/^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(seen ?? '') && v !== 'none' ? 'wrong' : '', title: 'One of the colours above, or #20c060', placeholder: 'usual', spellcheck: 'false', onchange: (e) => set(e.target.value.trim() || undefined) });
    // The colours of the design system first: they belong together, and follow the plate a layout has.
    const known = h('span', { class: 'swatches' }, Object.entries(KIT.NAMES).map(([k, n]) => h('button', { type: 'button', class: v === `@${k}` ? 'on' : '', title: n, style: `background:${KIT.color(`@${k}`, theme())}`, onclick: () => set(`@${k}`) })));
    return h('span', { class: 'col' }, known, h('span', { class: 'row tight' }, h('input', { type: 'color', value: hex, class: 'swatch', title: 'Any other colour', oninput: (e) => { e.target.nextElementSibling.value = e.target.value; }, onchange: (e) => set(e.target.value) }), text));
  };
  const pickInput = (v, options, set) => h('select', { onchange: (e) => set(e.target.value) }, options.map(([k, n]) => { const o = h('option', { value: k }, n); o.selected = k === (v ?? options[0][0]); return o; }));
  const live = (formula) => h('span', { class: 'live', 'data-now': formula ?? '' });
  const VALUE = /\[[^\]]+\]|\{[^{}]+\}/g, ONE_VALUE = /^(?:\[[^\]]+\]|\{[^{}]+\})$/, COMPARED = /^\s*(\[[^\]]+\]|\{[^{}]+\})\s*(<=|>=|==|!=|<|>)\s*(-?\d+(?:\.\d+)?)\s*$/;
  /// L:SWITCH or LIGHT NAV, bool as a formula has it: in brackets.
  const asValue = (s) => (/^(?:[BL]:[^[\](){}]+|[^[\](){}]+,[^[\](){},]+)$/i.test(s) ? `[${s}]` : s);
  const COMPARE = [['', 'is on (not 0)'], ['<', 'is below'], ['>', 'is above'], ['==', 'is'], ['!=', 'is not'], ['<=', 'is at most'], ['>=', 'is at least']];
  /// A formula of sim values, with the window to find one and what it is now. when: it says when something is so, often
  /// one value compared with a number: that is three things to choose, not a formula to write.
  function valueInput(v, set, show = (x) => x, when = false) {
    const c = COMPARED.exec(v ?? ''), value = c ? c[1] : v ?? '';
    const put = (x, op = c?.[2], n = c?.[3]) => set(!x ? undefined : op && ONE_VALUE.test(x) ? `${x} ${op} ${n}` : x);
    // Another value found: it takes the place of the one in the formula, the rest stays.
    const found = (x) => { const old = value.match(VALUE) ?? []; put(old.length === 1 && ONE_VALUE.test(x) ? value.replace(old[0], () => x) : x); };
    return h('span', { class: 'col' },
      h('span', { class: 'row tight' }, h('input', { value, title: value, spellcheck: 'false', placeholder: '[LIGHT NAV, bool]', onchange: (e) => put(asValue(e.target.value.trim())) }), h('button', { type: 'button', class: 'small', title: 'Find a value of the cockpit', onclick: () => find('value', found) }, 'Find…')),
      c || (when && ONE_VALUE.test(value)) ? h('span', { class: 'row tight' }, pickInput(c?.[2] ?? '', COMPARE, (op) => put(value, op, c?.[3] ?? 0)), c ? numInput(+c[3], (n) => put(value, c[2], n), '', { need: true }) : null) : null,
      value ? live(show(value)) : null);
  }
  /// settings: those of the component that hold a display, to choose from too ("$display").
  const displayInput = (v, set, settings = []) => {
    const own = [...new Set([...settings.map((f) => `$${f.id}`), .../\$/.test(v ?? '') ? [v] : []])], opt = (id, name) => { const o = h('option', { value: id }, name); o.selected = id === v; return o; };
    return h('select', { onchange: (e) => set(e.target.value) }, v ? null : h('option', { value: '' }, 'Choose a display…'),
      own.length ? h('optgroup', { label: 'A setting of this component' }, own.map((id) => opt(id, settings.find((f) => `$${f.id}` === id)?.name ?? id))) : null,
      displayGroups(own.includes(v) ? '' : v).map(([what, ids]) => h('optgroup', { label: what }, ids.map((id) => opt(id, dname(id))))));
  };
  const isWhen = (name) => /\bwhen$/i.test(name);
  const controlInput = (v, set, show = (x) => x) => h('span', { class: 'col' },
    h('span', { class: 'row tight' }, h('input', { value: v ?? '', spellcheck: 'false', title: v ?? '', placeholder: 'B:… or L:…', onchange: (e) => set(e.target.value.trim()) }), h('button', { type: 'button', class: 'small', title: 'Find it in the cockpit, by moving it', onclick: () => find('control', set) }, 'Find…')),
    v ? h('span', { class: 'dznow' }, /^B:\w+$/i.test(v) ? h('span', {}, plainName(v.slice(2))) : null, live(show(`[${v}]`))) : h('span', { class: 'live bad' }, 'None yet: Find… shows them.'));
  const goodEvent = (e) => /\$/.test(e) || !!CockpitEvents.parse(C.eventWith(e, 1));
  const eventInput = (v, set, { remove = null, fill = (x) => x } = {}) => h('span', { class: 'row tight dzev' },
    h('input', { value: v ?? '', spellcheck: 'false', class: v && !goodEvent(v) ? 'wrong' : '', title: v && !goodEvent(v) ? 'The sim cannot take this event' : v ?? '', placeholder: 'B:… K:… or a key', onchange: (e) => set(e.target.value.trim()) }),
    h('button', { type: 'button', class: 'small', title: 'Find it in the cockpit, by moving it', onclick: () => find('event', set) }, 'Find…'),
    v ? h('button', { type: 'button', class: 'icon', title: 'Test: send it to the sim now', onclick: () => { showErr(''); note(''); send({ type: 'press', event: C.eventWith((fill.text ?? fill)(v), 0) }); } }, '\u25B6') : null,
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
    const stored = lib.find((c) => c.id === d?.id), lost = unsure, made = lib.some((c) => c.id === waitFor) ? waitFor : null;
    if (made) waitFor = null;
    else if (back && waitFor) { waitFor = null; note(AWAY); } // the connection was lost before the host had it
    unsure = null;
    back = false;
    // The connection was lost before the host answered: it was saved when that is what the host has now.
    if (lost !== null && stored && textOf(noFormer(stored)) === textOf(noFormer(JSON.parse(lost)))) { saving = lost; onSaved(d.id); }
    if (made && !dirty) load(made);
    else if (d && replaced === d.id) load(d.id, true);
    else if (d && !fresh && saving === null && (!stored || textOf(stored) !== base)) {
      // Another window did that. What is being made here stays.
      if (!dirty) { if (!finding && !dragging) load(d.id, true); }
      else { told = document.body.dataset.tab === 'components'; note(stored ? 'Another window changed this component too. Save puts yours in its place, Revert shows the other one.' : 'Another window deleted this component. Save puts yours back.'); }
    }
    replaced = null;
    renderLibrary();
    layoutsChanged();
  }
  /// Another aircraft was loaded, or more of its controls are known: components may have other controls in it.
  function onCockpit({ aircraft, controls, all }) {
    loaded = { aircraft, controls, all };
    where = { cockpit: C.cockpitOf(loaded) };
    layoutsChanged();
    if (d && !dragging) afterTyping(() => { if (d) { fillIn(); askForValues(); render(); } });
  }
  /// A component as text: the same for the same content, in whatever order it is written.
  const textOf = (c) => JSON.stringify(c, (k, v) => (k === 'was' ? undefined : v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));
  const noFormer = (c) => ({ ...c, fields: c.fields.map(({ former, ...f }) => f) }); // without the names fields had before: the host adds those
  /// d becomes the host's copy; what is selected stays selected. Each field remembers the short name it has there (was).
  function take(c) {
    const at = d ? sel.map((p) => [isArea(p), (isArea(p) ? d.areas : d.parts).indexOf(p)]) : [];
    d = clone(c);
    for (const f of d.fields) f.was = f.id;
    base = textOf(d);
    origin = clone(d);
    sel = at.map(([area, i]) => (area ? d.areas : d.parts)[i]).filter(Boolean);
    dirty = told = false;
  }
  /// Opens a component to change it; one that is not there (null, or deleted): back to the library.
  function load(id, keep = false) {
    const c = lib.find((x) => x.id === id);
    if (!keep) side = c && !c.parts.some((p) => p.kit !== 'plate') ? 'add' : 'whole';
    if (!keep || !c) stopTrying();
    if (!keep || !c) { sel = []; d = null; dirty = false; }
    if (c) take(c);
    fresh = savedNow = false;
    saving = after = null;
    undo = []; redo = [];
    problems = []; // the check that changed() starts tells
    changed(false);
    render();
  }
  function open(id) {
    if (d && d.id === id) return;
    leave(() => { note(''); load(id); });
  }
  /// Does something that ends the work on this component, once its changes are saved or the person does not want them.
  function leave(then) {
    if (!dirty) return then();
    ask(`Save your changes to "${d.name}"?`, [['Save', 'primary', () => { if (save()) after = then; }], ['Don’t save', '', () => { dirty = false; renderBar(); then(); }], ['Cancel', '', null]]);
  }
  function ask(question, answers) {
    const box = byId('dzAsk');
    box.replaceChildren(h('p', {}, question), h('div', { class: 'row' }, answers.map(([name, cls, f]) => h('button', { class: cls, onclick: () => { box.close(); f?.(); } }, name))));
    box.showModal();
  }
  /// A new one, here only until it is saved.
  function start(c) {
    leave(() => {
      load(null);
      note('');
      take(c);
      fresh = true;
      side = 'add';
      changed(false);
      render();
    });
  }
  /// Back to what was saved. (A step like any other: Undo brings the changes back.)
  function revert() {
    const stored = fresh ? origin : lib.find((c) => c.id === d.id);
    if (!stored) return load(null);
    undo.push(last);
    redo = [];
    take(stored);
    changed(false);
    render();
    note('This is what was saved. Undo brings your changes back.', true);
  }
  const freeId = (base) => {
    const id = base.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[-_]+|-+$/g, '').slice(0, 50) || 'component';
    let n = id;
    for (let i = 2; lib.some((c) => c.id === n); i++) n = `${id}-${i}`;
    return n;
  };
  /// The first of name, name 2, name 3 that no component has.
  function freeName(name) { let s = name; for (let i = 2; lib.some((c) => c.name === s); i++) s = `${name.slice(0, 74)} ${i}`; return s; }
  function create(component) {
    leave(() => { if (send({ type: 'saveComponent', component })) waitFor = component.id; else note(AWAY); });
  }
  const AWAY = 'CockpitCast does not answer: nothing was saved. It connects again by itself; then try once more.';
  let saving = null;         // d as it was sent to the host: saved once the host says so
  let unsure = null;         // the same, when the connection was lost before it did
  let back = false;          // connected again: the library that comes next tells what the host has
  /// Returns whether it is on its way.
  function save() {
    if (!d || (!dirty && !fresh)) return false;
    // A new one gets its short name from its name, now that it has one.
    const { id } = d;
    if (fresh) { d.id = freeId(d.name); last = JSON.stringify(d); }
    const stored = lib.find((c) => c.id === d.id);
    if (stored && textOf(stored) !== base && !told) {
      told = true;
      note('Another window changed this component since you opened it. Save again to put yours in its place, or Revert to see the other one.');
      return false;
    }
    // Fields with another short name than before: the layouts keep what they say for them.
    const renamed = Object.fromEntries(d.fields.filter((f) => f.was && f.was !== f.id).map((f) => [f.was, f.id]));
    if (!send({ type: 'saveComponent', component: JSON.parse(textOf(d)), renamed })) { d.id = id; last = JSON.stringify(d); note(AWAY); return false; }
    saving = last;
    return true;
  }
  function onSaved(id) {
    const stored = lib.find((c) => c.id === id), asSent = last === saving;
    if (id !== d?.id || saving === null || !stored) return;
    const sent = JSON.parse(saving).fields;
    saving = null;
    fresh = told = false;
    // (Steps back to before a short name was changed would not fit the layouts any more.)
    if (d.fields.some((f) => f.was && f.was !== f.id)) { undo = []; redo = []; }
    // Changed again meanwhile: the host knows the short names that were sent, not those they have now.
    if (!asSent) { after = null; base = textOf(stored); for (const f of d.fields) f.was = sent.find((s) => (f.was ? s.was === f.was : !s.was && s.id === f.id))?.id; origin = clone(stored); last = JSON.stringify(d); dirty = textOf(d) !== base; return renderBar(); }
    take(stored);
    changed(false);
    savedNow = true;
    note('');
    render();
    const then = after;
    after = null;
    then?.();
  }
  /// The host refused something.
  function onError(message) { unsure = saving ?? unsure; waitFor = after = replaced = saving = null; note(message); } // (maybe something else: then the library shows that it was saved)
  /// To a layout, saved first if it must be; layout: its id, or '' for a new one.
  function put(layout) {
    const go = () => putOnLayout(layout, d.id);
    if (!dirty && !fresh) return go();
    if (save()) after = go;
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
      savedNow = false;
    }
    last = now;
    fillIn();
    askForValues();
    clearTimeout(checkTimer);
    checkTimer = setTimeout(check, 400);
  }
  function fillIn() { filled = d && C.fill(d, {}, {}, where); drawn = d && C.plain(filled, theme()); }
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
    const at = sel.map((p) => [isArea(p), (isArea(p) ? d.areas : d.parts).indexOf(p)]), { id } = d;
    to.push(last);
    d = { ...JSON.parse(from.pop()), id }; // (a new one got another id as it was saved)
    last = JSON.stringify(d);
    sel = at.map(([area, i]) => (area ? d.areas : d.parts)[i]).filter(Boolean);
    dirty = textOf(d) !== base;
    changed(false);
    note('');
    render();
  }
  async function check() {
    if (!d || !isLocal) return;
    try { ({ problems } = await api('/api/check-component', { component: d })); } catch (e) { problems = [e.message]; }
    renderProblems();
  }
  function renderProblems() {
    const all = [...new Set([...problems, ...(d ? C.formulas(drawn) : []).filter((f) => errors[f]).map((f) => `"${f}": ${errors[f]}`)].map((s) => (/\[\]|^":/.test(s) ? 'A control is not chosen yet: Find… shows those of the cockpit.' : s)))];
    byId('dzProblems').replaceChildren(...all.slice(0, 4).map((p) => h('div', {}, p)));
  }
  /// A line for the person, in the builder and over the library. act: [what a button beside it says, what it does].
  function note(text, good = false, act = null) {
    for (const id of ['dzNote', 'dzHomeNote']) {
      const box = byId(id);
      box.classList.toggle('good', good);
      box.replaceChildren(text, ...(act && text ? [' ', h('button', { type: 'button', class: 'small', onclick: () => { note(''); act[1](); } }, act[0])] : []));
    }
  }

  // ---- drawing ----
  /// The values components show in this window: from the sim, or in Demo the ones typed in.
  const compiled = new Map(); // formula -> what compile() made of it, or null
  function formulaOf(f) {
    if (!compiled.has(f)) { if (compiled.size > 1000) compiled.clear(); let c = null; try { c = CockpitValues.compile(f); } catch {} compiled.set(f, c); }
    return compiled.get(f);
  }
  /// What a value of the cockpit is in Demo: the number typed in, else as on the cards: a flight where all is on.
  const demo = (k) => tests[k] ?? (k[0] === '[' ? EXAMPLE(k) : V.get(k, 0));
  const values = { get: (f, fb = 0) => (dataMode === 'demo' ? formulaOf(f)?.eval(demo) ?? fb : V.get(f, fb)) };
  /// The values of the cockpit in these formulas, each once: [{ key, formula }].
  const cockpitValues = (list) => [...new Map(list.flatMap((f) => formulaOf(f)?.refs ?? []).map((r) => [r.key, { key: r.key, formula: r.kind === 'gauge' ? `{${r.key}}` : r.key }])).values()];
  /// The glass displays in a component, over its drawing. (On a screen they are items of the layout.)
  function drawDisplays(ctx, w, hh, def, onCard = false) {
    const { k, x, y } = C.place(def, w, hh);
    for (const p of def.displays ?? []) { ctx.save(); ctx.translate(x + p.x * k, y + p.y * k); drawGlass(ctx, p.w * k, p.h * k, p, onCard); ctx.restore(); }
  }
  /// A component and the displays in it, drawn when one of them changed.
  function redraw(ctx, w, hh, def, more, onCard, seen, V = values) {
    const anew = C.redraw(ctx, w, hh, def, V, more, seen), news = CockpitGauges.changed((seen.glass ??= {}), (def.displays ?? []).flatMap((p) => glassNow(p.display)));
    if (anew || news) drawDisplays(ctx, w, hh, def, onCard);
  }
  let seen = {}; // of the drawing
  function drawAnew() { seen = {}; for (const t of thumbs) Object.assign(t, { done: false, seen: {} }); }
  function frame() {
    drawThumbs();
    const cv = byId('dzCanvas');
    if (!d || !cv?.isConnected) return;
    const dpr = sizeCanvas(cv), ctx = cv.getContext('2d');
    redraw(ctx, cv.clientWidth, cv.clientHeight, drawn, { picture, dpr, lit: (trying?.lit ?? []).map(({ area, how }) => ({ area, how: how() })).filter((l) => l.how) }, false, seen);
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
      const text = !f ? '' : errors[f] ? errors[f] : dataMode === 'demo' ? `Demo: ${short(values.get(f))}` : V.live ? `Now: ${short(values.get(f))}` : 'No data without a flight';
      if (el.textContent !== text) { el.textContent = text; el.classList.toggle('bad', !!errors[f]); el.classList.toggle('idle', !errors[f] && dataMode !== 'demo' && !V.live); }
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
  let thumbs = [];           // [{ cv, def, seen, done }]
  const EXAMPLE = (key) => (/percent/i.test(key) ? 100 : /psi|celsius|knots|feet/i.test(key) ? 75 : /degrees/i.test(key) ? 45 : /gallons|pounds/i.test(key) ? 18 : key[0] === '[' ? 1 : 60);
  /// The words on a component, for the search: what it is called, what is printed on it, what it works.
  const printed = (c) => [...c.fields.map((f) => (['text', 'control'].includes(f.kind) ? f.value : '')), ...c.parts.flatMap((p) => (p.type === 'group' ? printed(p) : [p.text, p.title]))];
  const wordsOf = (c) => withSynonyms([c.name, c.group || 'my components', ...printed(c)].filter(Boolean).join(' ').replace(/[$_]/g, ' ').toLowerCase());
  // What people may call it otherwise: a word of the cockpit -> more words for the search.
  const SYNONYMS = [[/lit words|light/, 'warning annunciator lamp'], [/magneto|ignition/, 'magnetos ignition key starter'], [/kohlsman|baro/, 'altimeter baro qnh pressure setting'], [/de-?ice|anti.?ice|pitot/, 'deice de-ice anti-ice pitot heat'], [/gear/, 'landing gear undercarriage wheels'], [/seat ?belt/, 'seatbelt sign'], [/light nav|nav light|position light/, 'navigation lights'], [/heading|hdg/, 'heading hdg'], [/altitude/, 'altitude alt'], [/battery|alternator|electrical|avionics/, 'electric power master'], [/flap/, 'flaps']];
  const withSynonyms = (s) => `${s} ${SYNONYMS.filter(([k]) => k.test(s)).map(([, more]) => more).join(' ')}`;
  const example = { get: (f, fb = 0) => formulaOf(f)?.eval(EXAMPLE) ?? fb };
  function card(c, onclick, sub = null) {
    const cv = h('canvas');
    thumbs.push({ cv, def: C.resolve(c), seen: {}, done: false });
    return h('button', { type: 'button', class: 'dzcard', title: c.note ?? c.name, onclick }, cv, h('span', {}, c.name), sub && h('small', {}, sub));
  }
  function drawThumbs() {
    if (!thumbs.length) return;
    thumbs = thumbs.filter((t) => t.cv.isConnected);
    for (const t of thumbs) {
      if (t.done || !t.cv.clientWidth) continue;
      let waits = false;
      const dpr = sizeCanvas(t.cv), ctx = t.cv.getContext('2d');
      redraw(ctx, t.cv.clientWidth, t.cv.clientHeight, t.def, { dpr, picture: (a) => { const p = picture(a); waits ||= !p; return p; } }, true, t.seen, example);
      t.done = !waits && !(t.def.displays ?? []).some((p) => !pictureOf(p.display) && (!catalog || savedPics[p.display]?.loading));
    }
  }
  /// The library by its groups, people's own first: [[group, components]]. A group is theirs when nothing in it is as it
  /// came with CockpitCast; the list may be a part of the library (a search), which does not change that.
  function groups(list) {
    const all = new Map([['My components', []]]);
    for (const c of list) { const g = c.group || 'My components'; all.set(g, [...(all.get(g) ?? []), c]); }
    const came = ([g]) => lib.some((c) => (c.group || 'My components') === g && readyMade[c.id] === 'same');
    return [...all].filter(([, l]) => l.length).sort((a, b) => came(a) - came(b));
  }
  let libraryDrawn = '';
  function renderLibrary() {
    const words = byId('dzSearch').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const list = lib.filter((c) => { const s = words.length && wordsOf(c); return words.every((w) => s.includes(w)); }), gone = Object.keys(readyMade).filter((id) => readyMade[id] === 'deleted'), key = JSON.stringify([list, words, gone]);
    if (!d && key !== libraryDrawn) {
      libraryDrawn = key;
      byId('dzLibrary').replaceChildren(...groups(list).flatMap(([g, l]) => [h('h2', {}, g), h('div', { class: 'dzcards' }, l.map((c) => card(c, () => open(c.id))))]), ...(list.length ? [] : [h('div', { class: 'hint' }, 'Nothing found. You can make it yourself: New panel, or change one that is nearly right.')]), ...(gone.length ? [h('div', { class: 'row', style: 'margin-top:16px' }, h('button', { onclick: () => send({ type: 'restoreComponents', ids: gone }) }, `Bring back the ${gone.length} that came with CockpitCast and were deleted`))] : []));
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
    document.querySelector('#side [data-tab=components]').textContent = dirty ? 'Components *' : 'Components';
    byId('dzTitle').replaceChildren(h('b', {}, d?.name ?? ''), h('small', { class: dirty ? 'dirty' : '' }, dirty ? 'Unsaved changes' : fresh ? 'New, not saved yet' : savedNow ? 'Saved' : ''));
    byId('dzPut').replaceChildren(h('option', { value: '' }, 'Put on a layout…'), ...layouts.map((l) => h('option', { value: l.id }, l.name)), h('option', { value: '+' }, 'A new layout'));
    for (const b of document.querySelectorAll('#dzTry button')) b.classList.toggle('on', (b.dataset.try === '1') === !!trying);
    byId('dzSave').disabled = !dirty && !fresh;
    byId('dzRevert').disabled = !dirty;
    byId('dzTheme').value = d?.theme ?? '';
    byId('dzUndo').disabled = !undo.length;
    byId('dzRedo').disabled = !redo.length;
  }
  function renderParts() {
    const row = (p, list) => h('div', { class: `item dzpart${sel.includes(p) ? ' active' : ''}`, ...clickable((e) => select(p, e.shiftKey || e.ctrlKey)) },
      h('span', {}, nameOf(p), outside(p) ? h('small', { class: 'dirty' }, ' outside, not seen') : nameOf(p) === (p.name || kindOf(p)) ? null : h('small', {}, ` ${p.type === 'group' ? p.name : kindOf(p)}`)),
      h('span', { class: 'dzmove' }, h('button', { class: 'icon', title: 'Forward: over the others', onclick: (e) => { e.stopPropagation(); move(p, list, 1); } }, '▲'), h('button', { class: 'icon', title: 'Back: under the others', onclick: (e) => { e.stopPropagation(); move(p, list, -1); } }, '▼')));
    patchKids(byId('dzParts'), (d ? [
      h('h2', {}, 'On it, front to back'), ...[...d.parts].reverse().map((p) => row(p, d.parts)), ...(d.parts.length ? [] : [h('div', { class: 'hint' }, 'Nothing yet.')]),
      ...(d.areas.length ? [h('h2', {}, 'Touch areas'), ...[...d.areas].reverse().map((p) => row(p, d.areas))] : [])] : []));
  }
  /// The same part with its fields filled in.
  const filledOf = (p) => (isArea(p) ? filled.areas : filled.parts)[(isArea(p) ? d.areas : d.parts).indexOf(p)];
  /// Nothing of it lies on the component.
  function outside(p) { const r = filledOf(p); return !p.bind && (r.x + r.w <= 0 || r.y + r.h <= 0 || r.x >= d.width || r.y >= d.height); }
  /// The plate everything sits on.
  const isBack = (p) => p.kit === 'plate' && !(p.x > 0 || p.y > 0) && p.w >= d.width && p.h >= d.height;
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
    if (!dragging) scale = Math.max(0.1, Math.min((wrap.clientWidth - 48) / d.width, (wrap.clientHeight - 48) / d.height, 5));
    const grid = +byId('dzGrid').value, px = (v) => `${v * scale}px`;
    const stage = h('div', { class: `stage edit${grid && grid * scale > 4 ? ' grid' : ''}`, style: `width:${px(d.width)};height:${px(d.height)};${grid ? `background-size:${px(grid)} ${px(grid)}` : ''}`, onpointerdown: (e) => { if (e.target === stage) select(null); } }, h('canvas', { id: 'dzCanvas' }));
    if (tried) {
      stage.className = 'stage trying';
      trying = touch.areas(stage, drawn, { x: 0, y: 0, k: scale, key: 'try', states: knobs });
      stage.addEventListener('pointerdown', () => { sentNow = false; }, true);
      stage.onpointerup = () => { if (sentNow) return; if (touch.selected) note('It is chosen (green): drag up or right for more, down or left for less.', true); else if (trying?.lit.some((l) => l.open?.())) note('The cover is open (green): tap once more within 5 seconds to switch.', true); };
      wrap.replaceChildren(stage);
      return frame();
    }
    if (!d.parts.some((p) => p.kit !== 'plate') && !d.areas.length) stage.append(h('div', { class: 'dzempty' }, h('b', {}, 'Put something on it'), 'Choose a switch, a knob or a light at the right.'));
    const showAreas = byId('dzAreas').checked;
    for (const [list, area] of [[d.parts, false], [d.areas, true]]) {
      list.forEach((p, i) => {
        if (area && !showAreas && !sel.includes(p)) return;
        const now = () => (area ? filled.areas : filled.parts)[i], r = now();
        const el = h('div', { class: `dzbox${area ? ' area' : ''}${sel.includes(p) ? ' sel' : ''}${isBack(p) ? ' back' : ''}`, title: nameOf(p), style: `left:${px(r.x)};top:${px(r.y)};width:${px(r.w)};height:${px(r.h)}`, onpointerdown: (e) => drag(e, p) });
        if (sel.length === 1 && sel[0] === p) {
          el.append(h('div', { class: 'handle', onpointerdown: (e) => drag(e, p, 'size') }));
          if (p.type === 'path') r.points.forEach(([x, y], n) => el.append(h('div', { class: 'dot', title: 'Drag this corner', style: `left:${x * 100}%;top:${y * 100}%`, onpointerdown: (e) => drag(e, p, 'point', n) })));
          if (p.pivot || p.bind?.rotate) { const [x, y] = C.pivotOf(r); el.append(h('div', { class: 'pivot', title: 'It turns around this point: drag it', style: `left:${px(x - r.x)};top:${px(y - r.y)}`, onpointerdown: (e) => drag(e, p, 'pivot') })); }
          if (p.type === 'choose') r.positions.forEach((q, n) => { if (p.tap === 'next' || p.tap === 'updown') return; el.append(h('div', { class: 'spot', title: 'A tap near here chooses this position: drag it', style: `left:${px((q.x ?? r.x + r.w / 2) - r.x)};top:${px((q.y ?? r.y + r.h / 2) - r.y)}`, onpointerdown: (e) => drag(e, p, 'spot', n) }, q.name || short(q.value))); });
        }
        el.stands = p; // (an element has a "part" of its own)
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
  const touch = CockpitTouch.create({ raw: (f) => (dataMode !== 'demo' && errors[f] ? null : values.get(f, 0)), id: () => 'editor', send: (m) => {
    // (What is let go goes where it was held: Live or Demo may have been chosen meanwhile, or the component be gone.)
    const held = heldUp.get(m.id), live = m.type === 'release' ? !!held?.live : dataMode !== 'demo';
    const events = m.type === 'press' ? m.events ?? [m.event] : m.type === 'hold' ? m.down : held?.up ?? [];
    if (m.type === 'hold') heldUp.set(m.id, { up: m.up, live }); else if (m.type === 'release') heldUp.delete(m.id);
    if (live) send(m);
    if (!d) return;
    sentNow ||= events.length > 0;
    const who = d.parts.find((p, i) => p.type === 'group' && filled.parts[i].areas.some((a) => eventsOf(a).includes(events[0])));
    note(events.length ? (!live ? `Demo, nothing goes to the sim. ${who ? nameOf(who) : 'It'} would send ` : `${who ? `${nameOf(who)}: sent` : 'Sent'} to the cockpit: `) + events.join(', ') : '', true);
    if (!live) events.forEach(pretend);
  } });
  let sentNow = false;       // something since the finger went down
  const heldUp = new Map(); // what is held -> { up: what is sent when it is let go, live: it went to the cockpit }
  const eventsOf = (a) => [a.events, a.release, a.inc, a.dec, a.incInner, a.decInner, a.push, ...(a.positions ?? []).map((p) => p.events)].flat().filter(Boolean);
  /// Demo: the values an event would change. A switch of ours tells which position it asked for; else the control itself.
  function pretend(event) {
    const e = CockpitEvents.parse(event);
    if (!e) return;
    if (e.kind === 'B' || e.kind === 'L') { const k = `[${e.kind}:${e.name}]`, now = demo(k); tests[k] = e.op === 'toggle' ? (now ? 0 : 1) : e.op === 'add' ? now + e.value : e.value; }
    for (const a of drawn.areas) {
      const at = a.type === 'choose' ? a.positions?.find((p) => p.events?.includes(event))?.value : a.type === 'slide' ? a.events?.map((x) => placed(x, event)).find((x) => x !== null) : undefined;
      if (at !== undefined && a.value) reach(a.value, at);
    }
    // And what the common ones are known to do: K:GEAR_SET:1, K:AP_MASTER, K:HEADING_BUG_INC.
    const turned = /^(K:\w+)_(INC|DEC)$/.exec(event);
    for (const v of cockpit.common) {
      const k = `[${v.name}, ${v.unit}]`, at = v.set === event ? (demo(k) ? 0 : 1) : placed(v.set ?? '', event);
      if (turned && v.set === `${turned[1]}_SET:{}`) { const to = demo(k) + (turned[2] === 'INC' ? 1 : -1); tests[k] = v.unit === 'degrees' ? (to + 360) % 360 : to; }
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
    note(!yes ? '' : dataMode === 'demo' ? 'Use the mouse as a finger. This is a demo: nothing goes to the sim. Choose Live data to work your cockpit.' : 'Use the mouse as a finger: it works your cockpit now, like a screen.', true);
    render();
  }

  let lastClick = null;      // where, when it was a click and no drag
  // Drags a part (all the selected ones), its size, a corner, the point it turns around, or a position's place.
  function drag(e, p, what = 'move', n = 0) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    document.activeElement?.blur?.(); // what was typed counts
    if (![...d.parts, ...d.areas].includes(p)) return;
    const more = e.shiftKey || e.ctrlKey, had = sel.includes(p) && !more, back = isBack(p);
    if (!had) { select(p, more); if (!sel.includes(p)) return; }
    const x0 = e.clientX, y0 = e.clientY, r = (isArea(p) ? filled.areas : filled.parts)[(isArea(p) ? d.areas : d.parts).indexOf(p)];
    const from = sel.filter((q) => what !== 'move' || !isBack(q)).map((q) => ({ q, was: clone(q) })), at0 = C.pivotOf(r), spot0 = what === 'spot' ? [r.positions[n].x ?? r.x + r.w / 2, r.positions[n].y ?? r.y + r.h / 2] : null, point0 = what === 'point' ? r.points[n] : null;
    // A turned part: corners and sizes follow its own directions.
    const turn = what === 'size' || what === 'point' || what === 'pivot' ? -(((r.rotate || 0) + (r.bind?.rotate?.v ? Number(C.mapValue(r.bind.rotate.map, values.get(r.bind.rotate.v, 0), !!r.bind.rotate.step)) || 0 : 0)) * Math.PI) / 180 : 0;
    let moved = false;
    const onMove = (ev) => {
      const sx = (ev.clientX - x0) / scale, sy = (ev.clientY - y0) / scale;
      if (!moved && Math.hypot(sx, sy) * scale < 3) return;
      if (what === 'move' && back) return; // the plate under everything does not come along by accident
      moved = true;
      const dx = sx * Math.cos(turn) - sy * Math.sin(turn), dy = sx * Math.sin(turn) + sy * Math.cos(turn);
      if (what === 'move') {
        // The first one snaps to the grid, the others keep their distance to it.
        const a = from.find((f) => f.q === p).was, mx = snap(+a.x + dx) - a.x || 0, my = snap(+a.y + dy) - a.y || 0;
        for (const { q, was } of from) {
          shift(q, mx, my, was);
        }
      } else if (what === 'size') { p.w = Math.max(LEAST, snap(r.w + dx)); p.h = ev.shiftKey ? round((p.w * r.h) / r.w) : Math.max(LEAST, snap(r.h + dy)); }
      else if (what === 'pivot') p.pivot = [snap(at0[0] + dx), snap(at0[1] + dy)];
      else if (what === 'spot') Object.assign(p.positions[n], { x: snap(spot0[0] + dx), y: snap(spot0[1] + dy) });
      else if (what === 'point') p.points = p.points.with(n, [Math.round((point0[0] + dx / r.w) * 1000) / 1000, Math.round((point0[1] + dy / r.h) * 1000) / 1000]);
      fillIn();
      renderStage();
      renderForm();
    };
    dragging = true;
    const done = (ev) => {
      dragging = false;
      removeEventListener('pointermove', onMove);
      removeEventListener('pointerup', done);
      removeEventListener('pointercancel', done);
      const same = lastClick && Math.hypot(ev.clientX - lastClick[0], ev.clientY - lastClick[1]) < 5;
      lastClick = moved ? null : [ev.clientX, ev.clientY];
      if (moved) {
        // The plate made larger or smaller: the component goes with it.
        if (back) Object.assign(d, { width: clamp(p.w, 10, 5000), height: clamp(p.h, 10, 5000) });
        fillIn();
        settle();
        changed();
        return render();
      }
      // A click, not a drag: what is on top under the mouse, and with the next click there what lies under that.
      if (had && what === 'move' && ev.type === 'pointerup') {
        const under = document.elementsFromPoint(ev.clientX, ev.clientY).map((x) => x.stands).filter((q) => q && (!isBack(q) || q === p)), order = [...[...d.areas].reverse(), ...[...d.parts].reverse()].filter((q) => under.includes(q));
        if (order.length) select(order[same && sel.length === 1 ? (order.indexOf(p) + 1) % order.length : 0]);
      }
      catchUp();
    };
    addEventListener('pointermove', onMove);
    addEventListener('pointerup', done);
    addEventListener('pointercancel', done);
  }
  const round = (v) => Math.round(v * 10) / 10, LEAST = 4;
  /// After a drag: what was put over the edge would be cut off there. For a control the component grows; a part of one's
  /// own design may be meant so, the person is asked.
  function settle() {
    // (A place that is a setting, $top, stays what it is: nothing here can bring it inside.)
    const over = (p) => { const r = filledOf(p); return !r.rotate && !p.bind && ((typeof p.x === 'number' && (r.x < 0 || r.x + r.w > d.width)) || (typeof p.y === 'number' && (r.y < 0 || r.y + r.h > d.height))); };
    const out = sel.filter(over);
    if (!out.length) return;
    if (out.some((p) => p.type === 'group')) { const { width, height } = d; grow(out); return note(d.width > width || d.height > height ? 'It is larger now, so that all of it shows.' : '', true); }
    note(`${out.length > 1 ? 'Some parts are' : `"${nameOf(out[0])}" is`} partly outside: ${out.every((p) => p.type === 'display') ? 'a display gets smaller there' : 'it is cut off there'}.`, false, ['Make it all larger', () => { grow(out.filter((p) => [...d.parts, ...d.areas].includes(p))); edited(); }]);
  }
  /// Makes the component large enough for these; to the left and up by moving everything the other way.
  function grow(list) {
    const M = 5, across = list.filter((p) => typeof p.x === 'number').map(filledOf), down = list.filter((p) => typeof p.y === 'number').map(filledOf), dx = Math.max(0, ...across.map((q) => (q.x < 0 ? M - q.x : 0))), dy = Math.max(0, ...down.map((q) => (q.y < 0 ? M - q.y : 0)));
    const right = Math.max(d.width + dx, ...across.map((q) => (q.x + q.w > d.width ? q.x + q.w + dx + M : 0))), below = Math.max(d.height + dy, ...down.map((q) => (q.y + q.h > d.height ? q.y + q.h + dy + M : 0)));
    resize(right, below);
    for (const p of [...d.parts, ...d.areas]) if (!isBack(p) && (dx || dy)) shift(p, dx, dy);
    fillIn();
  }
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
    byId('dzFollows').firstElementChild.textContent = dataMode === 'demo' ? `Try other values (${list.length})` : `Values of the cockpit it follows (${list.length})`;
    byId('dzValues').replaceChildren(h('div', { class: 'hint' }, dataMode === 'demo' ? 'Type what the cockpit would say, and see what it does. Nothing goes to the sim.' : 'What the cockpit says now.'),
      ...list.map(({ key: k, formula }) => h('div', { class: 'row tight' }, h('code', {}, formula), dataMode === 'demo'
        ? [0, 1].map((v) => h('button', { type: 'button', class: 'icon', onclick: (e) => { tests[k] = v; e.target.parentElement.querySelector('input').value = v; } }, v)).concat(h('input', { type: 'number', step: 'any', value: tests[k] ?? (k[0] === '[' ? demo(k) : ''), placeholder: 'moves', oninput: (e) => { if (e.target.value === '') delete tests[k]; else tests[k] = +e.target.value || 0; } })) : live(formula))));
  }

  // ---- the form on the right ----
  function renderForm() {
    const box = byId('dzForm');
    if (side === 'part' && !sel.length) side = 'whole';
    if (d) renderReady();
    for (const b of document.querySelectorAll('#dzSide button')) { b.classList.toggle('on', b.dataset.side === side); b.disabled = !d || (b.dataset.side === 'part' && !sel.length); }
    byId('dzAdd').hidden = side !== 'add';
    const one = sel[0], about = !d || side === 'add' ? '' : JSON.stringify([d.id, side, side === 'part' && sel.map((p) => [p.type, (isArea(p) ? d.areas : d.parts).indexOf(p)])]);
    const list = !about ? [] : side === 'whole' ? componentForm() : sel.length > 1 ? [h('h2', {}, `${sel.length} selected`), h('div', { class: 'hint' }, 'Drag them together, or use the arrow keys. Shift and a click takes one more, or one away.'), partButtons()] : partForm(one).flat().filter(Boolean);
    if (about === formAbout) patchKids(box, list); else box.replaceChildren(...list);
    formAbout = about;
  }
  let formAbout = '';       // what the form on the page is about
  const opened = new Set(); // the settings with their name and kind shown
  /// The component's name or group. The title on the plate follows the name, until it is another one.
  function rename(k, v) {
    if (k === 'name' && !v) return renderForm();
    const plate = d.parts.find((p) => p.kit === 'plate');
    if (k === 'name' && plate?.title === d.name.toUpperCase()) plate.title = v.toUpperCase();
    d[k] = v;
    edited();
  }
  function componentForm() {
    const text = (k, name, max) => label(name, h('input', { value: d[k], maxlength: max, onchange: (e) => rename(k, e.target.value.trim()) }));
    const came = readyMade[d.id];
    const kinds = [['text', 'Text'], ['number', 'Number'], ['control', 'Cockpit control'], ['value', 'Value'], ['event', 'Event'], ['color', 'Colour'], ['display', 'Glass display'], ['layout', 'Page (a layout)']];
    // One row for each setting: what it starts with. What only a builder changes is behind its button.
    const setting = (f) => h('div', { class: 'dzset' },
      fieldRow(f, fieldInput(f, f.value, (v, all) => { if (GOES.includes(f.kind)) chose(d, f, String(v ?? ''), all); else { choseDisplay(d, f, v); f.value = String(v ?? ''); } edited(); }, fillAll)),
      h('button', { type: 'button', class: 'icon', title: 'Its name and kind, or remove it', 'aria-expanded': String(opened.has(f.id)), onclick: () => { if (!opened.delete(f.id)) opened.add(f.id); renderForm(); } }, '\u22EF'),
      opened.has(f.id) ? h('div', { class: 'dzdef' },
        label('Called', h('input', { value: f.name, maxlength: 60, onchange: (e) => { f.name = e.target.value; edited(); } })),
        label('Kind', pickInput(f.kind, kinds, (v) => { f.kind = v; edited(); })),
        label('Short name', h('input', { value: f.id, spellcheck: 'false', onchange: (e) => renameField(f, e.target.value.trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_')) })),
        h('div', { class: 'hint' }, `Write $${f.id} in a part or a touch area: this setting then stands there.`),
        h('button', { type: 'button', class: 'small danger', onclick: () => { d.fields.splice(d.fields.indexOf(f), 1); edited(); } }, 'Remove this setting')) : null);
    const add = h('button', { type: 'button', class: 'small', onclick: () => { let n = 1; while (d.fields.some((f) => f.id === `field${n}`)) n++; opened.add(`field${n}`); d.fields.push({ id: `field${n}`, name: `Setting ${n}`, kind: 'text', value: '' }); edited(); } }, '+ Add a setting');
    const settings = d.fields.length
      ? [h('h2', {}, 'Settings'), h('div', { class: 'hint' }, 'What it starts with. Each copy on a layout or a panel can have its own.'), ...fieldsShown(d).map(setting), ...positionsTable(d), h('div', { class: 'row', style: 'margin-top:8px' }, add)]
      : [h('details', { class: 'grp', style: 'margin-top:16px' }, h('summary', {}, 'Settings ', h('small', {}, 'for one design with many uses')), h('div', { class: 'hint' }, 'What can be different each time it is used: a name, the switch it works, a colour.'), add)];
    const about = [h('h2', {}, 'Component'), text('name', 'Name', 80), text('group', 'Group in the list', 40),
      label('Size', h('span', { class: 'row tight' }, numInput(d.width, (v) => { resize(+v, d.height); edited(); }), '×', numInput(d.height, (v) => { resize(d.width, +v); edited(); }))),
      h('div', { class: 'row', style: 'margin-top:10px' }, came ? null : h('button', { onclick: copy }, 'Duplicate'), h('button', { title: 'A file with this component and its pictures, to give to other people', onclick: () => (dirty || fresh ? note('Save it first.', false, ['Save', save]) : download({ components: [d.id] }, d.id)) }, 'Export'), armed(h('button', { class: 'danger' }, 'Delete'), came ? 'Click again to delete' : 'Click again: it is gone for good', removeWhole))];
    return [came ? h('div', { class: 'dzcame' }, 'This one came with CockpitCast. A change shows on every layout that has it. To make one of your own from it:', h('div', { class: 'row', style: 'margin-top:6px' }, h('button', { class: 'small', title: 'Makes a copy that is yours', onclick: copy }, 'Duplicate'), came === 'changed' ? armed(h('button', { class: 'small' }, 'Put it back as it came'), 'Click again: your changes to it go', () => { if (send({ type: 'restoreComponents', ids: [d.id] })) replaced = d.id; else note(AWAY); }) : null)) : null,
      ...(d.fields.length ? [...settings, ...about] : [...about, ...settings])].filter(Boolean);
  }
  function renameField(f, id) {
    if (!/^[a-z][a-z0-9_]*$/.test(id) || id.length > 32 || d.fields.some((x) => x !== f && x.id === id)) { note('A short name starts with a letter and is used once.'); return renderForm(); }
    // Everywhere it is used too: in parts, touch areas and the fields after it. A control on this component has fields of
    // its own: where one of them has the same short name, that one is meant.
    // (A page has a second value, $page_here.)
    const old = uses(f.id, 'gi'), lit = uses(`${f.id}_here`, 'gi'), named = (v) => (f.kind === 'layout' ? v.replace(lit, `\${${id}_here}`) : v);
    const walk = (v) => (typeof v === 'string' ? named(v.replace(old, `\${${id}}`)) : Array.isArray(v) ? v.map(walk) : v?.type === 'group' ? inside(v) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)])) : v);
    const inside = (g) => {
      const at = (id) => g.fields.findIndex((x) => x.id === id), own = at(f.id), value = (id, v) => (own >= 0 && at(id) > own ? v : walk(v));
      return { ...g, fields: g.fields.map((x) => ({ ...x, value: value(x.id, x.value) })), ...(g.also ? { also: g.also.map((a) => ({ ...a, values: Object.fromEntries(Object.entries(a.values).map(([k, v]) => [k, value(k, v)])) })) } : {}), ...(g.fields.some((x) => x.id === f.id) ? {} : { parts: walk(g.parts), areas: walk(g.areas) }) };
    };
    const at = d.fields.indexOf(f), now = { ...d, parts: walk(d.parts), areas: walk(d.areas), fields: d.fields.map((x, i) => (i === at ? { ...x, id } : i > at ? { ...x, value: walk(x.value) } : x)) };
    if (textOf(C.fill(now)) !== textOf(C.fill(d))) { note(`"${id}" has another meaning in this component: take another short name.`); return renderForm(); }
    opened.add(id);
    d = now;
    sel = [];
    edited();
  }
  /// The input for a field of this kind. fill: what a formula in it is with the fields filled in.
  function fieldInput(f, v, set, fill, settings) {
    if (f.kind === 'number') return numInput(v, set, '', { need: true });
    if (f.kind === 'color') return colorInput(v, set);
    if (f.kind === 'control') return controlInput(v, set, fill);
    if (f.kind === 'value') return valueInput(v, set, fill, isWhen(f.name));
    if (f.kind === 'event') return eventInput(v, set, { fill });
    if (f.kind === 'display') return displayInput(v, set, settings);
    if (f.kind === 'layout') return pickInput(v ?? '', [['', 'Back: what the screen shows normally'], ...layouts.map((l) => [l.id, l.name]), ...(v && !layouts.some((l) => l.id === v) ? [[v, /\$/.test(v) ? v : `${v} (not there any more)`]] : [])], set);
    return h('input', { value: v ?? '', maxlength: 400, onchange: (e) => set(e.target.value) });
  }
  /// A button that acts on the second click, within 8 s, but not on a double click. (Drawn again for something else, it
  /// starts from the first.)
  const armed = (b, text, action) => {
    const was = b.textContent, off = (e) => { if (e.dataset.sure) { delete e.dataset.sure; e.classList.remove('armed'); e.textContent = was; } };
    b.handlers = { onclick: ({ currentTarget: e }) => {
      if (e.dataset.sure) { if (Date.now() - e.dataset.sure < 500) return; off(e); return action(); }
      e.dataset.sure = Date.now();
      e.classList.add('armed');
      e.textContent = text;
      const at = e.dataset.sure;
      setTimeout(() => { if (e.dataset.sure === at) off(e); }, 8000);
    } };
    b.onclick = b.handlers.onclick;
    return b;
  };
  const fieldRow = (f, input) => { const l = label(f.name, input); l.dataset.field = f.id; return l; };
  /// Fills the fields in a formula; .text: in an event or a text.
  const fillWith = (c, given, outside) => { const values = C.valuesOf(c, given, outside); return Object.assign((s) => C.fillFormula(s, values), { text: (s) => C.fillText(s, values) }); };
  const fillAll = Object.assign((s) => fillWith(d)(s), { text: (s) => fillWith(d).text(s) });
  function partForm(p) {
    const set = (k) => (v) => { if (v === undefined || (Array.isArray(v) && !v.length && !['events', 'inc', 'dec', 'positions'].includes(k))) delete p[k]; else p[k] = v; edited(); };
    const input = ([k, name, kind, extra]) => {
      const v = p[k];
      if (kind === 'num') return label(name, numInput(v, set(k), extra));
      if (kind === 'color') return label(name, colorInput(v, set(k)));
      if (kind === 'pick') return label(name, pickInput(v, extra, set(k)));
      if (kind === 'check') return label(name, h('span', {}, h('input', { type: 'checkbox', checked: v ?? extra, onchange: (e) => set(k)(e.target.checked) })));
      if (kind === 'value') return label(name, valueInput(v, set(k), fillAll, isWhen(name)));
      if (kind === 'events') return label(name, eventsInput(v, set(k), fillAll));
      if (kind === 'names') return label(name, tableRows(v ?? [], set(k), (w, put) => h('input', { value: w, maxlength: 40, onchange: (e) => put(e.target.value) }), (rows) => [(+rows.at(-1)?.[0] || 0) + (rows.length ? 1 : 0), 'WORD']));
      if (kind === 'points') return label(name, h('span', { class: 'col' }, pickInput('', [['', 'Drag the corners, or take one'], ...Object.keys(SHAPES).map((n) => [n, n])], (n) => { if (n) set(k)(SHAPES[n]); }),
        h('span', { class: 'row tight' }, h('button', { class: 'small', onclick: () => { const q = p.points, a = q.at(-1) ?? [0, 0], b = q[0] ?? [1, 1]; set(k)([...q, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]]); } }, '+ Corner'), p.points.length > 2 ? h('button', { class: 'small', onclick: () => set(k)(p.points.slice(0, -1)) }, '− Corner') : null)));
      if (kind === 'asset') return label(name, h('button', { class: 'small', onclick: () => choosePicture((asset) => set(k)(asset)) }, 'Choose another…'));
      if (kind === 'display') return label(name, displayInput(v, set(k), d.fields.filter((f) => f.kind === 'display')));
      if (kind === 'positions') return positionsForm(p, set(k));
      return label(name, h('input', { value: v ?? '', maxlength: 200, placeholder: extra ?? '', onchange: (e) => set(k)(e.target.value || undefined) }));
    };
    const at = (k) => numInput(p[k], (v) => set(k)(v ?? 0), '', 'wh'.includes(k) ? { least: LEAST, need: true } : { need: true }), where = [label('Position', h('span', { class: 'row tight' }, at('x'), at('y'))), label('Size', h('span', { class: 'row tight' }, at('w'), at('h')))];
    if (p.type === 'group') return [h('h2', {}, p.name || kindOf(p)),
      ...(p.fields.length ? fieldsShown(p).map((f) => fieldRow(f, fieldInput(f, f.value, (v, all) => { if (GOES.includes(f.kind)) { chose(p, f, String(v ?? ''), all); knownFor(p, f, v, p); } else { choseDisplay(p, f, v); f.value = String(v ?? ''); } edited(); }, fillWith(p, {}, C.valuesOf(d)), d.fields.filter((x) => x.kind === 'display')))) : [h('div', { class: 'hint' }, 'There is nothing to choose: it works as it is.')]),
      ...positionsTable(p),
      ...othersForm(p, {}, p, (use) => { delete p.for; Object.assign(p, use); edited(); }, C.valuesOf(d)),
      h('h2', {}, 'Place'), ...where, partButtons(),
      moreHint(),
      stays(p) ? h('div', { class: 'hint' }, stays(p)) : h('div', { class: 'hint' }, 'To change how it looks or what a touch does: ', h('button', { class: 'small', title: 'It becomes parts and touch areas that you can change one by one. Its settings become what they are now.', onclick: () => breakUp(p) }, 'Take it apart'))];
    return [h('h2', {}, isArea(p) ? `Touch area: ${AREA_NAMES[p.type]}` : kindOf(p)),
      p.type === 'display' ? h('div', { class: 'hint' }, 'A glass display of the cockpit. On a screen it lies over the rest of the component.') : null,
      p.type === 'kit' && KIT.PARTS[p.kit].note ? h('div', { class: 'hint' }, KIT.PARTS[p.kit].note) : null,
      isArea(p) ? h('div', { class: 'hint' }, { press: 'A finger presses it. With "When let go" it acts while held, and lets go by itself if the screen is lost.', choose: 'A tap puts the control in a position.', turn: 'A drag turns it, like the knobs of a layout: up or right is right. A tap selects it.', slide: 'A drag moves it from where it is now.' }[p.type]) : null,
      label('Name', h('input', { value: p.name ?? '', maxlength: 40, placeholder: String(nameOf(p) ?? ''), onchange: (e) => set('name')(e.target.value.trim() || undefined) })),
      ...where,
      ...(p.type === 'kit' ? KIT.PARTS[p.kit].fields : FORMS[p.type]).map(input),
      ...(isArea(p) || p.type === 'display' ? [] : [label('Angle', numInput(p.rotate, set('rotate'), '0')), label('Opacity', numInput(p.opacity, set('opacity'), '1')), h('h2', {}, 'Follows a value'), ...bindForms(p)]),
      partButtons(),
      isBack(p) ? label('Colour', plateInput()) : null,
      p.type === 'kit' && !stays(p) ? h('div', { class: 'hint' }, 'Do you need another shape? ', h('button', { class: 'small', title: 'The part becomes shapes that you can change one by one. Settings it used ($name) become what they are now.', onclick: () => breakUp(p) }, 'Take it apart')) : null];
  }
  /// The plate's colour: the layout's choice, or always this one.
  const plateInput = () => pickInput(d.theme ?? '', [['', 'As the layout has it'], ...Object.entries(KIT.THEMES).map(([k, t]) => [k, t.name])], setTheme);
  function setTheme(v) { if (v) d.theme = v; else delete d.theme; edited(); }

  // A selector as KIT.selector() makes it, and nothing changed in it since: its positions are a list to add to and to
  // take from; the names, the knob and the places to tap follow.
  const nude = (parts) => parts.flatMap((p) => (p.kit !== 'plate' ? [p] : p.title ? [{ type: 'kit', kit: 'label', name: 'Name', x: p.x + 13, y: p.y + 5, w: p.w - 26, h: 18, text: p.title }] : []));
  function selectorOf(c) {
    const now = (id) => c.fields.find((f) => f.id === id)?.value ?? '', numbers = c.fields.filter((f) => /^n\d+$/.test(f.id)).map((f) => +f.id.slice(1));
    if (numbers.length < 2 || numbers.length > KIT.MOST) return null;
    const positions = numbers.map((n) => ({ n, name: now(`n${n}`), value: now(`v${n}`) })), made = KIT.selector({ positions });
    const same = (parts) => textOf([c.width, c.height, c.parts, c.areas]) === textOf([made.width, made.height, parts, made.areas]);
    return same(made.parts) || same(nude(made.parts)) ? positions : null;
  }
  /// Its own values and those for other aircraft.
  const valuesFor = ({ values, also }) => [values ?? {}, ...(also ?? []).map((a) => a.values)];
  /// Makes the selector c again with these positions. One that stays keeps its number, and so what layouts say for it; a
  /// new one gets a number that nothing here or on a layout had. Its other settings stay.
  function remake(c, positions) {
    const now = (id) => c.fields.find((f) => f.id === id), used = [...c.fields, ...(c === d ? origin.fields : [])].map((f) => f.id).concat(c === d ? layouts.flatMap((l) => l.gauges.filter((g) => g.options?.component === d.id).flatMap((g) => valuesFor(g.options).flatMap(Object.keys))) : valuesFor(c).flatMap(Object.keys));
    let last = Math.max(0, ...used.filter((id) => /^[nv]\d+$/.test(id)).map((id) => +id.slice(1)));
    const made = KIT.selector({ label: now('label')?.value ?? '', control: now('control')?.value ?? '', positions: positions.map((p) => ({ ...p, n: p.n ?? ++last })) });
    const own = selectorOf(c)?.flatMap((p) => [`n${p.n}`, `v${p.n}`]) ?? [], theirs = c.fields.filter((f) => !own.includes(f.id) && !made.fields.some((m) => m.id === f.id));
    made.fields = [...made.fields.map((m) => { const f = now(m.id); return !f ? m : { ...f, value: m.value, name: /^Position \d+: /.test(f.name) ? m.name : f.name }; }), ...theirs];
    if (!c.parts.some((p) => p.kit === 'plate')) made.parts = nude(made.parts);
    // As large as it was drawn: it keeps its shape in the box it has.
    if (c.type === 'group' && [c.w, c.h].every((v) => typeof v === 'number')) {
      const k = Math.min(c.w / c.width, c.h / c.height);
      shift(c, (c.w - c.width * k) / 2, (c.h - c.height * k) / 2);
      Object.assign(c, { w: round(made.width * k), h: round(made.height * k) });
    }
    Object.assign(c, made);
    if (c.type === 'group' && (c.x + c.w > d.width || c.y + c.h > d.height)) { fillIn(); grow([c]); }
  }
  /// The settings of a control that are not in its list of positions.
  const fieldsShown = (c) => (selectorOf(c) ? c.fields.filter((f) => !/^[nv]\d+$/.test(f.id)) : c.fields);
  const TOO_MANY = (n) => `This control was seen in ${n} positions: a selector has ${KIT.MOST} at most, so the positions stay as they were.`;
  function positionsTable(c) {
    const list = selectorOf(c);
    if (!list) return [];
    const put = (l) => { remake(c, l); edited(); };
    return [h('h2', {}, 'Positions'), h('div', { class: 'hint' }, 'They come by themselves when you find the control by moving it through all of them.'), h('div', { class: 'dzpos' }, h('small', {}, 'Name'), h('small', {}, 'Value'), h('span', {}),
      list.flatMap((p, i) => [h('input', { value: p.name, maxlength: 40, title: 'What is written there', onchange: (e) => put(list.with(i, { ...p, name: e.target.value.trim() })) }), numInput(p.value, (v) => put(list.with(i, { ...p, value: v })), '', { need: true }),
        h('button', { type: 'button', class: 'icon', title: 'Remove', disabled: list.length <= 2, onclick: () => put(list.filter((_x, j) => j !== i)) }, '×')])),
      list.length < KIT.MOST ? h('button', { type: 'button', class: 'small', onclick: () => put([...list, { name: String(list.length), value: Math.max(...list.map((p) => +p.value || 0)) + 1 }]) }, '+ Add a position') : null].filter(Boolean);
  }

  /// Why p cannot be taken apart, or ''. (Its pieces have no other aircraft and no page: they would be what they are now.)
  function stays(p) {
    if (p.type !== 'group') return /_here\b/.test(JSON.stringify(p)) ? 'It is lit on its page: it stays whole.' : '';
    if (p.also?.length) return 'To take it apart, first remove what it has under Other aircraft.';
    if (p.fields.some((f) => f.kind === 'layout')) return 'To change how it looks, open it by itself: it is in the list at the left.';
    return p.parts.map((q) => (q.type === 'group' ? stays(q) : '')).find(Boolean) ?? '';
  }
  /// A ready-made part as the shapes it is made of, or a control as its parts and touch areas, for one's own design.
  function breakUp(p) {
    const i = d.parts.indexOf(p), { parts, areas } = JSON.parse(JSON.stringify(p.type === 'group' ? C.apart(d, i) : { parts: C.simple(filled.parts[i]).map((q, n) => ({ ...q, name: `${nameOf(p)} ${n + 1}`.slice(0, 40) })), areas: [] }));
    if (p.theme && d.parts.length === 1) d.theme = p.theme; // alone here: its own plate colour stays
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
      valueInput(b.v, (v) => put(k, { ...b, v: v ?? '0' }), fillAll, k === 'show'),
      k === 'show' ? h('div', { class: 'hint' }, 'Hidden at other times.') : [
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
      h('div', { class: 'hint' }, 'What is written there and how the knob turns are parts of your own: change them to fit. (The Selector under Add does all of it by itself.)'),
      ...list.map((q, i) => h('details', { class: 'grp', open: true }, h('summary', {}, q.name || `Position ${i + 1}`, h('small', {}, ` ${q.value}`)),
        label('Name', h('input', { value: q.name ?? '', maxlength: 40, onchange: (e) => set(list.with(i, { ...q, name: e.target.value })) })),
        label('Value', numInput(q.value, (v) => set(list.with(i, { ...q, value: v ?? 0 })))),
        label('Sends', eventsInput(q.events, (v) => set(list.with(i, { ...q, events: v })), fillAll)),
        near ? label('Place', h('span', { class: 'row tight' }, numInput(q.x, (v) => set(list.with(i, { ...q, x: v }))), numInput(q.y, (v) => set(list.with(i, { ...q, y: v }))))) : null,
        h('button', { class: 'small danger', onclick: () => set(list.filter((_x, j) => j !== i)) }, 'Remove'))),
      h('button', { class: 'small', onclick: () => set(spread(p, [...list, { value: (+list.at(-1)?.value || 0) + (list.length ? 1 : 0), events: [] }])) }, '+ Add a position'));
  }
  /// Positions without a place get one: in a row along the longer side, or around the middle when it is nearly square.
  function spread(p, list) {
    const n = list.length, tall = p.h >= p.w, square = n > 2 && Math.min(p.w, p.h) > 0.7 * Math.max(p.w, p.h), step = Math.min(60, 300 / (n - 1));
    if (square) return list.map((q, i) => { const a = ((i - (n - 1) / 2) * step * Math.PI) / 180; return q.x !== undefined ? q : { ...q, x: round(+p.x + p.w / 2 + p.w * 0.4 * Math.sin(a)), y: round(+p.y + p.h / 2 - p.h * 0.4 * Math.cos(a)) }; });
    return list.map((q, i) => (q.x !== undefined ? q : { ...q, x: round(+p.x + (tall ? p.w / 2 : (p.w * (i + 0.5)) / n)), y: round(+p.y + (tall ? (p.h * (n - i - 0.5)) / n : p.h / 2)) }));
  }
  /// That more than one can be chosen, where there is more than one.
  const moreHint = () => (d.parts.filter((p) => !isBack(p)).length > 1 ? h('div', { class: 'hint' }, 'Shift and a click chooses one more: to move them together, or to put them in a row.') : null);
  function partButtons() {
    // In the middle of the component, all selected ones as they lie to each other.
    const middle = (at, len, whole) => () => {
      const known = sel.filter((p) => typeof p[at] === 'number' && typeof p[len] === 'number');
      if (!known.length) return;
      const low = Math.min(...known.map((p) => p[at])), high = Math.max(...known.map((p) => p[at] + p[len])), by = round((d[whole] - low - high) / 2);
      for (const p of known) shift(p, at === 'x' ? by : 0, at === 'y' ? by : 0);
      edited();
    };
    return h('div', { class: 'dzdo' }, sel.length > 1 ? [h('button', { title: 'All at the same height as the largest one', onclick: () => lineUp('y', 'h') }, 'In a row'), h('button', { title: 'All under each other, as the widest one', onclick: () => lineUp('x', 'w') }, 'In a column')] : null, h('button', { title: 'In the middle, left to right', onclick: middle('x', 'w', 'width') }, 'Middle ↔'), h('button', { title: 'In the middle, up and down', onclick: middle('y', 'h', 'height') }, 'Middle ↕'), h('button', { onclick: duplicate }, 'Duplicate'), h('button', { class: 'danger', onclick: remove }, 'Remove'));
  }
  /// The middles of all selected ones on one line with that of the largest, and none on another.
  function lineUp(at, len) {
    const all = sel.filter((p) => typeof p[at] === 'number' && typeof p[len] === 'number' && !isBack(p)), first = all.reduce((a, b) => (b[len] > a[len] ? b : a), all[0]);
    if (!first) return;
    for (const p of all) { const by = round(first[at] + first[len] / 2 - p[at] - p[len] / 2); shift(p, at === 'x' ? by : 0, at === 'y' ? by : 0); }
    const [along, size] = at === 'y' ? ['x', 'w'] : ['y', 'h'], sorted = all.filter((p) => typeof p[along] === 'number' && typeof p[size] === 'number').sort((a, b) => a[along] - b[along]);
    sorted.forEach((p, i) => { const by = i ? round(sorted[i - 1][along] + sorted[i - 1][size] - p[along]) : 0; if (by > 0) shift(p, along === 'x' ? by : 0, along === 'y' ? by : 0); });
    fillIn();
    grow(all);
    edited();
  }
  function duplicate() {
    const one = sel.length === 1 && sel[0].type === 'group' ? sel[0] : null, to = one && room(one.w, one.h); // a control: beside the others, not on them
    sel = sel.map((p) => { const c = clone(p); shift(c, one ? to.x - p.x : 10, one ? to.y - p.y : 10); (isArea(p) ? d.areas : d.parts).push(c); return c; });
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
    const parts = plate ? nude(from.parts) : from.parts;
    const g = { type: 'group', name: c.name.slice(0, 40), ...room(c.width, c.height), w: c.width, h: c.height, width: c.width, height: c.height, ...(from.theme && !plate ? { theme: from.theme } : {}), fields: from.fields, parts, areas: from.areas };
    d.parts.push(g);
    sel = [g];
    side = 'part';
    edited();
    const f = asks(g);
    if (!f) return pointAt(byId('dzForm'), g.fields.find((x) => x.kind === 'layout')?.id);
    find(f.kind, (v, all) => {
      chose(g, f, v, all);
      knownFor(g, f, v, g);
      edited();
      // Its name goes with it; the field is ready for another.
      pointAt(byId('dzForm'), 'label');
    }, whichFor(c));
  }
  /// The cursor goes to this setting: it is the next thing to choose.
  function pointAt(box, field) { const input = field && box?.querySelector(`[data-field=${field}] :is(input, select)`); input?.focus(); input?.select?.(); }
  /// What to ask for when c is put somewhere: the control it moves, or for a light what it tells.
  const asks = (c) => c.fields.find((f) => f.kind === 'control') ?? (c.fields.some((f) => f.kind === 'event') ? undefined : c.fields.find((f) => f.kind === 'value' && isWhen(f.name)));
  const whichFor = (c) => (asks(c)?.kind === 'value' ? `${c.name}: what of the cockpit does it show?` : `${c.name}: which control of the cockpit does it move?`);
  /// A control was chosen for the field f of c: its positions and its name go with it.
  function chose(c, f, v, all) {
    const list = selectorOf(c), seen = [...(all ?? [])].sort((a, b) => a - b), more = { ...learned(c, f.id, all), ...named(c, (id) => c.fields.find((x) => x.id === id)?.value ?? '', f, v) };
    f.value = v;
    for (const x of c.fields) if (x.id in more) x.value = more[x.id];
    // A selector gets as many positions as the control was seen in.
    if (list && seen.length > KIT.MOST) note(TOO_MANY(seen.length));
    else if (list && seen.length > 1 && seen.length !== list.length) remake(c, seen.map((x, i) => ({ n: list[i]?.n, name: short(x), value: short(x) })));
  }
  /// Another display for a frame (a component, or one on this one): its keys go with it.
  function choseDisplay(c, f, v) {
    if (f.kind === 'display' && !/\$/.test(v ?? '')) for (const [id, x] of Object.entries(C.unitOf(c.fields, v))) c.fields.find((q) => q.id === id).value = x;
  }
  // Settings whose choice can change others of the same control.
  const GOES = ['control', 'value', 'layout'];
  /// The name written at a control goes with the control (that of a light with what it shows, that of a page button with the
  /// layout), unless a person wrote another. now(id): what a field is.
  function named(c, now, f, v) {
    const l = c.fields.find((x) => x.id === 'label' && x.kind === 'text'), word = { control: shortName, value: valueName, layout: pageName }[f.kind];
    return l && (f.kind === 'layout' || (v && f === asks(c))) && v !== now(f.id) && now('label') === word(now(f.id)) ? { label: word(v) || now('label') } : {};
  }
  const pageName = (id) => (id ? (layouts.find((l) => l.id === id)?.name ?? id).toUpperCase().slice(0, 24) : 'BACK');
  /// [LIGHT BEACON, bool] is BEACON LIGHT; '' for a formula that is more than one value.
  const valueName = (v) => (/^\[[BL]:[^\]]+\]$/i.test(v) ? shortName(v.slice(1, -1)) : (cockpit.common.find((x) => `[${x.name}, ${x.unit}]` === v)?.label ?? '').toUpperCase());
  /// What to write at a control, from its name: B:LIGHTING_BEACON_1 is BEACON.
  const shortName = (v) => ({ 'DEICE PITOT': 'PITOT HEAT', 'ENGINE MAGNETO': 'IGNITION', PARKINGBRAKE: 'PARK BRAKE' })[plainShort(v)] ?? plainShort(v).replace(/^DEICE (.+)/, '$1 DE-ICE').replace(/(.) SELECTOR$/, '$1');
  const plainShort = (v) => v.replace(/^[BL]:/, '').replace(/^(LIGHTING|ELECTRICAL|AIRLINER|HANDLING|INSTRUMENT|LANDING_GEAR|XMLVAR|A\d+X?|\w{1,5}\d+NX?)_(?=[A-Z])/i, '').replace(/_\d+$/, '').replace(/_/g, ' ').trim().toUpperCase().slice(0, 24);
  /// The first free place for something this large, under the name on the plate; the component grows when it is full.
  const M = 5, onPlate = () => [...filled.parts.filter((p) => p.kit !== 'plate'), ...filled.areas], topOf = () => (d.parts.some((p) => p.kit === 'plate' && p.title) ? 25 : M);
  /// A free place on it as it is, or null.
  function freePlace(w, hh) {
    const taken = onPlate();
    for (let y = topOf(); y + hh <= d.height - M; y += 5) for (let x = M; x + w <= d.width - M; x += 5) if (!taken.some((p) => x < p.x + p.w && x + w > p.x && y < p.y + p.h && y + hh > p.y)) return { x, y };
    return null;
  }
  function room(w, hh) {
    const top = topOf(), taken = onPlate();
    if (!taken.length) resize(Math.max(d.width, w + 2 * M), Math.max(d.height, top + hh + M));
    const free = freePlace(w, hh);
    if (free) return free;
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
    const own = positionFields(c, control), all = [...(seen ?? [])].sort((a, b) => a - b);
    return all.length < 2 || all.length !== own.length ? {} : Object.fromEntries(own.map((f, i) => [f.id, short(all[i])]));
  }
  /// Those settings, or none when a position has no setting of its own.
  function positionFields(c, control) {
    const area = c.areas.find((a) => a.type === 'choose' && uses(control).test(a.value ?? '')), own = (area?.positions ?? []).map((p) => c.fields.find((f) => p.value === `$${f.id}`));
    return own.some((f) => !f) ? [] : own.sort((a, b) => a.value - b.value);
  }

  // ---- the same switch in other aircraft (components.js: also) ----
  /// The settings of c that can be different in another aircraft: what it moves, shows and sends, and the positions of that.
  /// (What follows from another setting, "[$control] > 0", does so there too.) given: what a layout says.
  const AIMS = ['control', 'event', 'value'];
  const differs = (c, given) => c.fields.filter((f) => (AIMS.includes(f.kind) ? !/\$/.test(given?.[f.id] ?? f.value) : f.kind === 'number' && uses(f.id).test(JSON.stringify(c.areas))));
  /// An aircraft's own variable (L:) was chosen: it is right for the loaded one. Whether another one has it, the sim does not say.
  /// (Where there are others, only if nothing says yet what it is for, and none of them is for the loaded one.) Any other
  /// control in its place is for no aircraft in particular. c: the component or control, given: what a layout says.
  function knownFor(use, f, v, c, given) {
    if (f !== aimOf(differs(c, given))) return;
    const here = loaded.aircraft, own = here && /\bL:/.test(v ?? '');
    if (!use.also?.length) { if (own) use.for = [here]; else delete use.for; } else if (own && !use.for?.length && !use.also.some((a) => a.for?.includes(here))) use.for = [here];
  }
  /// The setting it is all about: what it moves, else what it sends, else what it shows.
  const aimOf = (fields) => AIMS.map((k) => fields.find((f) => f.kind === k)).find(Boolean);
  /// use: { also, for } of a control in a component or of a component on a layout; put(use): the changed one.
  function othersForm(c, given, use, put, outside = {}) {
    const fields = differs(c, given), aim = aimOf(fields), also = use.also ?? [], here = loaded.aircraft;
    if (!aim) return [];
    const all = [{ for: use.for }, ...also], now = C.chosen(c, given, use, outside, where), at = (i, f) => all[i].values?.[f.id] ?? given?.[f.id] ?? f.value;
    // There is one for the loaded aircraft: a person named it, or the aircraft has its controls. Then the next one is for another aircraft.
    const its = C.controlsIn(c, C.valuesOf(c, { ...given, ...all[now].values }, outside)), served = all.some((a) => a.for?.includes(here)) || (its.length > 0 && its.every((n) => where.cockpit.has(n)));
    const next = here && !served ? here : null;
    const save = (list) => put({ also: list.slice(1), ...(list[0].for?.length ? { for: list[0].for } : {}) });
    /// These, with the one at place i the only one that is for the loaded aircraft.
    const claim = (list, i) => list.map(({ for: names = [], ...a }, j) => { const l = [...names.filter((n) => n !== here), ...(i === j ? [here] : [])]; return l.length ? { ...a, for: l } : a; });
    const add = () => find(aim.kind, (v, seen) => {
      const values = { [aim.id]: v, ...Object.fromEntries(aim.kind === 'control' ? positionFields(c, aim.id).map((f, i) => [f.id, String(i)]) : []), ...learned(c, aim.id, seen) };
      save(next ? claim([...all, { values }], all.length) : [...all, { values }]);
    }, `${c.name}: ${{ control: 'which control is it', event: 'what does it send', value: 'what does it show' }[aim.kind]} in ${next ? `the ${acName(next)}` : 'the other aircraft'}?`);
    const chip = (i, name) => h('span', { class: 'chip' }, acName(name), h('button', { type: 'button', class: 'icon', title: `Not for the ${acName(name)}`, onclick: () => save(all.map(({ for: names, ...a }, j) => { const l = names?.filter((n) => i !== j || n !== name); return l?.length ? { ...a, for: l } : a; })) }, '×'));
    const card = (a, i) => h('div', { class: `dzbind other${i ? '' : ' main'}${here && i === now ? ' now' : ''}` },
      h('div', { class: 'row tight' }, h('b', { style: 'flex:1' }, i ? plainName(String(at(i, aim)).replace(/^\[|\]$/g, '').replace(/^[BLK]:/, '')) || 'Nothing yet' : 'The one above'), here && i === now ? h('span', { class: 'live' }, 'used now') : null,
        i ? h('button', { type: 'button', class: 'icon', title: 'Remove', onclick: () => save(all.filter((_x, j) => j !== i)) }, '×') : null),
      a.for?.length ? h('div', { class: 'chips' }, 'For ', a.for.map((n) => chip(i, n))) : null,
      i ? fields.map((f) => fieldRow(f, fieldInput(f, at(i, f), (v, seen) => save(all.with(i, { ...a, values: { ...a.values, [f.id]: String(v ?? ''), ...(f === aim ? learned(c, f.id, seen) : {}) } })), fillWith(c, { ...given, ...a.values }, outside)))) : null,
      here && !a.for?.includes(here) && also.length ? h('button', { type: 'button', class: 'small', title: 'Whatever else could be used there', onclick: () => save(claim(all, i)) }, `Use it in the ${acName(here)}`) : null);
    const thing = aim.kind === 'value' ? 'value' : 'control', hint = also.length ? 'Each aircraft uses the one that is for it. An aircraft with none uses the first whose control (B:) it has.'
      : next ? `Does this not work in the ${acName(next)}? Add the ${thing} it has there: each aircraft then uses its own.`
      : `Another aircraft can have another name for this ${thing}. Load that aircraft and add its name here: each aircraft then uses its own.`;
    return [h('h2', {}, 'Other aircraft'), h('div', { class: 'hint' }, hint), ...(also.length ? all.map(card) : []),
      also.length < 16 ? h('button', { type: 'button', class: 'small', onclick: add }, next ? `+ Add one for the ${acName(next)}…` : '+ Add one for another aircraft…') : null].filter(Boolean);
  }
  function add(p, area) {
    if (!d) return;
    stopTrying();
    if (p.kit !== 'plate') p = { ...p, ...newPlace(p) };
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
  let findTimer = null, cameFrom = null;
  function find(mode, done, title = { value: 'Which value of the cockpit?', control: 'Which control of the cockpit does it move?', event: 'What does it send to the cockpit?' }[mode]) {
    finding = { mode, done };
    openFind(title);
  }
  function openFind(title) {
    recorded = [];
    cameFrom = document.activeElement;
    // (The keyboard stays in this window.)
    for (const e of document.body.children) if (e !== byId('find')) e.inert = true;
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
    for (const e of document.body.children) e.inert = false;
    if (cameFrom?.isConnected) cameFrom.focus();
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
    // (Its last positions: a control that never stands still has thousands.)
    recorded = [{ ...m, all: [...new Set([...(old?.all ?? [m.was]), m.value])].slice(-40) }, ...recorded.filter((r) => r !== old)].slice(0, 30);
    renderFind();
  }
  /// Takes v; all: the positions it was seen in, when it was found by moving it.
  function use(v, all) { const { done } = finding; closeFind(); done(v, all); }
  /// LIGHTING_BEACON_1 as people read it: Beacon light 1.
  const plainName = (n) => {
    const s = n.replace(/_/g, ' ').trim().toLowerCase().replace(/^lighting (.+?)(?: lights?)?( \d+)?$/, '$1 light$2').replace(/^handling /, '').replace(/^landing gear parking ?brake/, 'parking brake').replace(/^deice pitot/, 'pitot heat').replace(/^deice (.+?)( \d+)?$/, '$1 de-ice$2');
    const once = s.split(' ').filter((w, i, all) => w !== all[i - 1] || /^\d+$/.test(w)).join(' ');
    return once[0]?.toUpperCase() + once.slice(1);
  };
  let findDrawn = '';
  function renderFind() {
    if (finding.learn) return renderLearn();
    const { mode } = finding, typed = mode === 'value' ? asValue(byId('findText').value.trim()) : byId('findText').value.trim(), words = byId('findText').value.toLowerCase().split(/\s+/).filter(Boolean);
    const asked = words.map((w) => w.replace(/_/g, ' '));
    const hit = (...t) => { const s = withSynonyms(t.join(' ').toLowerCase().replace(/_/g, ' ')); return asked.every((w) => s.includes(w)); };
    // Of the hits, first those that have the words themselves, at the start of a word.
    const best = (list, name) => (asked.length ? list.map((x) => [` ${name(x).toLowerCase().replace(/[_:]/g, ' ')}`, x]).map(([s, x]) => [asked.filter((w) => s.includes(` ${w}`)).length, x]).sort((a, b) => b[0] - a[0]).map(([, x]) => x) : list);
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
    const row = (title, sub, now, v, extra, all) => h('div', { class: `findrow${v ? ' click' : ''}`, ...(v ? clickable(() => use(v, all)) : {}) }, h('div', {}, h('b', {}, title), h('small', {}, sub)), h('span', { class: 'live' }, now ?? ''), extra);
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
      ...section(cockpit.aircraft ? `Controls of the ${cockpit.aircraft}` : 'Controls of the aircraft', best(cockpit.controls.filter((c) => hit(c.name, plainName(c.name))), (c) => `${c.name} ${plainName(c.name)}`).map((c) => control(c.name, c.value === null ? '' : short(c.value), c.value === null ? [] : [c.value]))),
      ...(mode === 'control' ? [] : section('Common to all aircraft', best(cockpit.common.filter((v) => hit(v.label, v.name, v.group)), (v) => `${v.label} ${v.name}`).map((v) => value(v)))),
      ...(mode === 'event' ? section('Keys of cockpit displays, and autopilot keys', Object.entries(window.COCKPIT_EVENTS || {}).flatMap(([n, list]) => list.filter((e) => hit(n, e)).map((e) => row(e, n, '', e)))) : []),
      ...section('What you typed', [typed && (mode === 'event' ? goodEvent(typed) : mode === 'control' ? /^[BL]:[^:[\]]+$/i.test(typed) : !!formulaOf(typed)) ? row(typed, mode === 'event' ? 'Send exactly this' : 'Use exactly this', '', typed) : null]),
      h('div', { class: 'hint' }, `Is it not here? Type its name above, for example ${{ event: 'L:MY_SWITCH:1', control: 'L:MY_SWITCH', value: '[L:MY_SWITCH] or [LIGHT NAV, bool]' }[mode]}. The guide of an add-on often has a list.`));
  }
  // The positions of a touch area, by moving the switch through all of them.
  function learnPositions(p) {
    finding = { learn: p };
    findDrawn = '';
    openFind('Which switch or lever is it?');
  }
  function renderLearn() {
    const pick = (r) => {
      const p = finding.learn, isControl = r.kind === 'control', set = isControl ? `B:${r.name}:{}` : cockpit.common.find((v) => `[${v.name}, ${v.unit}]` === r.key)?.set;
      const all = [...r.all].sort((a, b) => a - b), field = /^\[\$(\w+)\]$/.exec(p.value ?? '')?.[1], f = isControl && d.fields.find((x) => x.id === field && x.kind === 'control');
      closeFind();
      if (f) {
        // The area works whatever control its setting holds: that setting is what was found.
        const held = selectorOf(d) || Object.keys(learned(d, f.id, all)).length;
        chose(d, f, `B:${r.name}`, all);
        if (held) { sel = d.areas.includes(p) ? [p] : d.areas.slice(0, 1); return edited(); }
      } else p.value = r.key;
      const to = f ? `$${f.id}:{}` : set, had = p.positions?.length === all.length ? [...p.positions].sort((a, b) => a.value - b.value) : [];
      p.positions = spread(p, all.map((value, i) => ({ name: '', ...had[i], value: +short(value), events: to?.endsWith(':{}') ? [to.replace('{}', () => short(value))] : had[i]?.events ?? [] })));
      edited();
    };
    byId('findList').replaceChildren(h('div', { class: 'findnow' }, h('b', {}, 'Move the switch in the cockpit through all its positions. '), 'Then choose it here.'),
      ...recorded.map((r) => h('div', { class: 'findrow click', ...clickable(() => pick(r)) }, h('div', {}, h('b', {}, r.kind === 'control' ? plainName(r.name) : r.name), h('small', {}, r.kind === 'control' ? r.name : r.key)), h('span', { class: 'live' }, [...r.all].sort((a, b) => a - b).map(short).join(', ')), h('span', { class: 'muted' }, `${r.all.length} positions`))),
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
        let file = null;
        try { file = JSON.parse(await input.files[0].text()); } catch {}
        if (file?.cockpitcast !== 1) return say('This is not a CockpitCast file. Choose a file that ends in .cockpitcast.json.');
        const got = await api('/api/import', input.files[0]);
        if (got.components.length && document.body.dataset.tab === 'components' && !dirty) { waitFor = got.components[0]; onComponents(lib, readyMade); }
        const what = [[got.components.length, 'component'], [got.layouts.length, 'layout']].filter(([n]) => n).map(([n, w]) => `${n} ${w}${n > 1 ? 's' : ''}`).join(' and ');
        say(`${got.added ? `Imported: ${what}.` : `You have this already: ${what}. Nothing was added.`}${got.missing ? ` ${got.missing === 1 ? 'One picture was' : `${got.missing} pictures were`} not in the file.` : ''}`, !got.missing);
      } catch (e) { say(`Not imported: ${e.message}`); }
    } });
    input.click();
  }
  const say = (t, good = false) => (document.body.dataset.tab === 'components' ? note(t, good) : showErr(t, good));

  // ---- what the Layouts section uses ----
  const filledIn = new Map(); // component and values, as text -> filled in
  let filledBefore = new Map(); // the same, before something changed: what is still the same is not drawn again
  function layoutsChanged() { filledBefore = new Map([...(filledBefore.size > 500 ? [] : filledBefore), ...filledIn]); filledIn.clear(); window.dispatchEvent(new Event('componentschanged')); }
  /// A layout's component, filled in for drawing; null when there is no such component. layout: its id.
  function defOf(options, theme, layout) {
    const key = JSON.stringify([options, theme, layout]);
    if (!filledIn.has(key)) {
      if (filledIn.size > 500) filledIn.clear();
      const c = lib.find((x) => x.id === options?.component), def = c ? C.resolve(c, options.values, theme, options, { ...where, layout }) : null, was = filledBefore.get(key);
      filledIn.set(key, was && JSON.stringify(was) === JSON.stringify(def) ? was : def);
    }
    return filledIn.get(key);
  }
  function drawItem(ctx, w, hh, options, dpr, { theme, layout }, onCard, seen) {
    const def = defOf(options, theme, layout);
    if (def) redraw(ctx, w, hh, def, { picture, dpr }, onCard, seen);
    else if (CockpitGauges.changed(seen, [options?.component, w, hh, dpr])) { ctx.setTransform(dpr, 0, 0, dpr, 0, 0); C.drawMissing(ctx, w, hh, options?.component ?? ''); }
  }
  /// What a layout keeps when a control was chosen for the field f: the control, the values of its positions, its name.
  function controlValues(c, options, f, v, all) {
    const now = (id) => options().values?.[id] ?? c.fields.find((x) => x.id === id)?.value ?? '', positions = selectorOf(c);
    if (positions && all?.length > 1 && all.length !== positions.length) showErr(`This control was seen in ${all.length} positions, but "${c.name}" has ${positions.length}. With "Change how it is built" you can give it more or fewer.`);
    return { [f.id]: v ?? '', ...learned(c, f.id, all), ...named(c, now, f, v ?? '') };
  }
  /// A component that came with CockpitCast was just put on a layout: asks which control it moves, or what a light shows.
  /// (One of the person's own knows it already.)
  function chooseControl(options, set) {
    const c = lib.find((x) => x.id === options().component), f = readyMade[c?.id] === 'same' && asks(c);
    if (f) find(f.kind, (v, all) => { set(controlValues(c, options, f, v, all), known(c, options(), f, v)); if (f.kind === 'value') pointAt(byId('compFields'), 'label'); }, whichFor(c));
    else pointAt(byId('compFields'), c?.fields.find((x) => x.kind === 'layout')?.id);
  }
  /// { also, for } of these options, once v was chosen in the loaded aircraft.
  const known = (c, { values, also, for: names }, f, v) => { const use = { also, for: names }; knownFor(use, f, v, c, values); return use; };
  /// Shows the settings of a component on a layout in box. options(): what the layout says; set({ field: value, ... }, { also, for }).
  function layoutForm(box, options, set) {
    const c = lib.find((x) => x.id === options().component), put = (values, use) => {
      set(values, use);
      // (The settings were made again while a person chose something in a window: not in this box any more.)
      if (box.isConnected) layoutForm(box, options, set); else window.dispatchEvent(new Event('componentschanged'));
    };
    if (!c) return patchKids(box, [h('div', { class: 'hint' }, 'This component is not here any more.')]);
    const { values } = options(), fill = fillWith(c, values);
    patchKids(box, [...c.fields.map((f) => fieldRow(f, fieldInput(f, values?.[f.id] ?? f.value, (v, all) => put(GOES.includes(f.kind) ? controlValues(c, options, f, v, all) : { [f.id]: v === undefined ? '' : String(v), ...(f.kind === 'display' ? C.unitOf(c.fields.map((x) => ({ ...x, value: options().values?.[x.id] ?? x.value })), v) : {}) }, known(c, options(), f, v)), fill))),
      ...othersForm(c, values, options(), (use) => put({}, use)),
      c.fields.length ? null : h('div', { class: 'hint' }, 'There is nothing to choose: it works as it is.'),
      h('div', { class: 'live bad', 'data-wrong': JSON.stringify(C.formulas(defOf(options()))) }),
      h('div', { class: 'row', style: 'margin-top:8px' }, h('button', { title: 'Changes it everywhere it is used', onclick: () => { setTab('components'); open(c.id); } }, 'Change how it is built…'))].filter(Boolean));
    askForValues();
    showNow();
  }

  // ---- the values this window asks the host for ----
  let asked = null, wantedBy = () => [];
  /// (None while the window is minimised or another tab is in front.)
  function askForValues(force = false) {
    const list = [...new Set([...(d && document.body.dataset.tab === 'components' ? C.formulas(drawn) : []), ...wantedBy().flatMap(({ options, theme: t, layout }) => C.formulas(defOf(options, t, layout))), ...[...document.querySelectorAll('[data-now]')].map((e) => e.dataset.now).filter(Boolean)])].sort();
    const text = document.hidden ? null : JSON.stringify(list);
    if (text === asked && !force) return;
    asked = text;
    send(text ? { type: 'subscribeData', maxHz: 30, vars: list } : { type: 'unsubscribeData' });
  }
  function onErrors(e) { errors = e; renderProblems(); showNow(); }

  // ---- wiring ----
  const on = (id, f) => { byId(id).onclick = f; };
  on('dzNew', () => { const name = freeName('My panel'); start({ id: freeId(name), name, group: '', width: 320, height: 200, fields: [], parts: [{ type: 'kit', kit: 'plate', x: 0, y: 0, w: 320, h: 200, title: name.toUpperCase(), screws: true }], areas: [] }); });
  const copy = () => create({ ...JSON.parse(textOf(d)), id: freeId(`${d.id}-copy`), name: freeName(`${d.name.slice(0, 70)} (copy)`), group: '' });
  const removeWhole = () => { if (fresh) return load(null); if (send({ type: 'deleteComponent', id: d.id })) replaced = d.id; else note(AWAY); };
  on('dzBack', () => open(null));
  on('dzImport', upload);
  on('dzSave', save);
  byId('dzSearch').oninput = renderLibrary;
  byId('dzPut').onchange = (e) => { const v = e.target.value; e.target.value = ''; if (v && d) put(v === '+' ? '' : v); };
  for (const b of document.querySelectorAll('#dzTry button')) b.onclick = () => tryIt(b.dataset.try === '1');
  on('dzRevert', revert);
  on('dzUndo', () => step(undo, redo));
  on('dzRedo', () => step(redo, undo));
  on('findClose', closeFind);
  byId('find').onpointerdown = (e) => { if (e.target === byId('find')) closeFind(); };
  byId('findText').oninput = () => { if (finding) renderFind(); };
  // Enter takes the first of what was searched for.
  byId('findText').onkeydown = (e) => { if (e.key !== 'Enter' || !e.target.value.trim()) return; e.preventDefault(); [...byId('findList').querySelectorAll('.findrow.click')].find((r) => !r.closest('.findnow'))?.click(); };
  byId('dzGrid').onchange = byId('dzAreas').onchange = () => renderStage();
  // The ready-made parts, drawn as they are; then the plain shapes for one's own designs.
  byId('dzAddKit').append(...[...new Set(Object.values(KIT.PARTS).map((k) => k.group))].flatMap((g) => [h('div', { class: 'dzgroup' }, g), h('div', { class: 'kit' }, Object.entries(KIT.PARTS).filter(([, k]) => k.group === g).map(([kit, k]) => {
    const cv = h('canvas', { width: 104, height: 72 }), part = { type: 'kit', kit, w: k.w, h: k.h, ...structuredClone(k.set ?? {}) };
    C.draw(cv.getContext('2d'), 104, 72, C.resolve({ width: k.w + 8, height: k.h + 8, parts: [{ ...part, x: 4, y: 4 }] }), { get: (f) => formulaOf(f)?.eval(() => 50) ?? 0 });
    return h('button', { title: k.note, onclick: () => d && add({ ...part, ...(kit === 'plate' ? { x: 0, y: 0, w: d.width, h: d.height } : {}) }, false) }, cv, h('span', {}, k.name));
  }))]));
  byId('dzTheme').append(h('option', { value: '' }, 'As the layout has it'), ...Object.entries(KIT.THEMES).map(([k, t]) => h('option', { value: k }, t.name)));
  byId('dzTheme').onchange = (e) => { if (d) setTheme(e.target.value); };
  byId('dzAddParts').append(...Object.entries(ADD_PARTS).map(([n, make]) => h('button', { onclick: () => d && add(make(), false) }, n)), h('button', { onclick: () => d && choosePicture((asset, w, hh) => { const k = Math.min(1, (d.width * 0.8) / w, (d.height * 0.8) / hh); add({ type: 'image', w: round(w * k), h: round(hh * k), asset }, false); }) }, 'Picture…'));
  byId('dzAddAreas').append(...Object.entries(ADD_AREAS).map(([n, make]) => h('button', { onclick: () => d && add(make(), true) }, n)));
  for (const b of document.querySelectorAll('#dzSide button')) b.onclick = () => { side = b.dataset.side; renderForm(); };
  // The drawing fills its place, whatever that is.
  new ResizeObserver(() => { if (document.body.dataset.tab === 'components') renderStage(); }).observe(byId('dzStage'));
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && finding) return closeFind();
    if (document.body.dataset.tab !== 'components' || finding || !d || byId('dzAsk').open) return;
    const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (dragging) { if (ctrl) e.preventDefault(); return; } // first the drag, to its end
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
      for (const p of sel) if (!isBack(p)) shift(p, arrows[0] * by, arrows[1] * by);
      edited();
    } else return;
    e.preventDefault();
  });

  return {
    afterTyping, onComponents, onCockpit, onSaved, onError, onErrors, onRecorded, open, bar: renderBar, frame, drawAnew, askForValues, defOf, drawItem, layoutForm, chooseControl, download, upload,
    /// The glass displays in a component on a layout, and in the one being built: their ids.
    displaysOf: (options) => (defOf(options)?.displays ?? []).map((p) => p.display),
    get displays() { return (drawn?.displays ?? []).map((p) => p.display); },
    /// The displays whose picture a card still waits for.
    get waiting() { return thumbs.filter((t) => !t.done).flatMap((t) => (t.def.displays ?? []).map((p) => p.display)); },
    /// It is a frame around a display, also when none is chosen yet.
    hasDisplay: (id) => !!defOf({ component: id, values: {} })?.displays,
    list: () => lib,
    /// What is loaded in the sim, or null.
    get aircraft() { return loaded.aircraft; },
    get dirty() { return dirty; },
    /// Of components: those people made or changed first.
    own: (id) => readyMade[id] !== 'same',
    /// Which components the layouts shown now have: () => [{ options, theme, layout }].
    set shown(f) { wantedBy = f; },
    /// The Components section comes up, or Live / Demo changed.
    shownNow() { askForValues(); render(); },
    connected() { asked = null; unsure = saving ?? unsure; back = true; saving = after = replaced = null; send({ type: 'subscribeComponents' }); askForValues(true); if (finding) send({ type: 'recordControls', on: true }); },
    note,
  };
})();
