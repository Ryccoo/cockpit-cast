// The page of a screen in the browser (public/screen.html), in a browser of a few lines: what it does while nothing
// changes, and what it asks the host for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const file = (f) => fs.readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
const SCRIPTS = [...['kit', 'values', 'gauges', 'components', 'touch', 'two-fingers'].map((f) => [f, file(`${f}.js`)]), ['screen', file('screen.html').split('<script>')[1].split('</script>')[0]]];

/// Opens /view on screen 1. say(message): from the host; pass(ms): time goes by, 60 pictures a second.
function open(more = {}, chip = '') {
  const w = { chip, drawn: [], tracks: [], now: 1000, calls: 0, looks: 0, sent: [], frames: [], timers: new Map(), byId: new Map(), sockets: [], decoded: [], n: 0 };
  class Target {
    on = {};
    addEventListener(type, f) { (this.on[type] ??= []).push(f); }
    removeEventListener() {}
    fire(type, more = {}) { for (const f of this.on[type] ?? []) f({ type, button: 0, buttons: 1, pointerId: 1, pointerType: 'touch', clientX: 5, clientY: 5, target: this, preventDefault() {}, stopPropagation() {}, ...more }); }
  }
  class Element extends Target {
    style = { setProperty() {} }; dataset = {}; children = []; classList = { add() {}, remove() {}, toggle() {}, contains: () => false }; width = 300; height = 150;
    get clientWidth() { return Math.round(parseFloat(this.style.width) || 0); }
    get clientHeight() { return Math.round(parseFloat(this.style.height) || 0); }
    get firstChild() { return (this.first ??= new Element()); }
    get lastChild() { return (this.last ??= new Element()); }
    set innerHTML(v) { this.children = []; }
    appendChild(c) { this.children.push(c); return c; }
    append(...c) { this.children.push(...c); }
    replaceChildren(...c) { this.children = c; }
    querySelector() { return new Element(); }
    querySelectorAll() { return []; }
    closest() { return null; }
    remove() { this.gone = true; }
    captureStream() { const t = { live: true, calls: w.calls, stop() { this.live = false; } }; w.tracks.push(t); return { getTracks: () => [t] }; }
    play() { return Promise.resolve(); }
    setPointerCapture() {}
    setAttribute() {}
    getBoundingClientRect() { return { left: 0, top: 0, right: this.clientWidth, bottom: this.clientHeight, width: this.clientWidth, height: this.clientHeight }; }
    // Counts every command, also one that draws nothing: a browser keeps those until the canvas is drawn.
    getContext(type, how) {
      if (type === 'webgl') return { getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 1, loseContext() {} }), getParameter: () => w.chip };
      if (!this.ctx) w.drawn.push({ cv: this, byProcessor: !!how?.willReadFrequently });
      return (this.ctx ??= new Proxy({}, {
        get: (t, k) => (k === 'canvas' ? this : k === 'getContextAttributes' ? () => how ?? {} : k === 'measureText' ? () => (w.calls++, { width: 10, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop() {} }) : k in t ? t[k] : () => { w.calls++; }),
        set: (t, k, v) => { w.calls++; t[k] = v; return true; },
      }));
    }
  }
  class WebSocket extends Target {
    readyState = 0;
    constructor() { super(); w.sockets.push(this); }
    send(m) { w.sent.push(JSON.parse(m)); }
  }
  const page = new Target(), document = Object.assign(new Target(), {
    hidden: false, body: new Element(), documentElement: new Element(), createElement: () => new Element(),
    getElementById: (id) => { if (!w.byId.has(id)) w.byId.set(id, new Element()); return w.byId.get(id); },
  });
  const timer = (every) => (f, ms = 0) => { const id = ++w.n; w.timers.set(id, { f, at: w.now + ms, every: every && Math.max(1, ms) }); return id; }, stop = (id) => w.timers.delete(id);
  const g = vm.createContext({
    document, WebSocket, console, URLSearchParams, URL, TextDecoder, TextEncoder, Blob, innerWidth: 800, innerHeight: 600, devicePixelRatio: 2,
    location: { search: '?screen=1', host: 'x', hostname: 'x', protocol: 'http:', pathname: '/view', href: 'http://x/view' }, localStorage: { getItem: () => null, setItem() {} },
    navigator: { userAgent: '' }, crypto: { randomUUID: () => 'tab', getRandomValues: (a) => a }, performance: { now: () => w.now },
    requestAnimationFrame: (f) => { w.frames.push(f); return ++w.n; }, setTimeout: timer(false), setInterval: timer(true), clearTimeout: stop, clearInterval: stop,
    addEventListener: (t, f) => page.addEventListener(t, f), removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }), Image: class { set src(v) {} }, fetch: () => new Promise(() => {}),
    createImageBitmap: () => new Promise((done) => w.decoded.push(done)),
  });
  g.window = g; g.globalThis = g;
  Object.assign(g, more);
  for (const [name, code] of SCRIPTS) vm.runInContext(code, g, { filename: name });
  w.document = document; w.page = page;
  w.raw = (formula) => vm.runInContext('V', g).raw(formula);
  w.inPage = (code) => vm.runInContext(code, g);
  w.say = (m) => w.sockets.at(-1).onmessage({ data: JSON.stringify(m) });
  w.pass = (ms) => {
    for (const end = w.now + ms; w.now < end;) {
      w.now += 1000 / 60;
      for (const [id, t] of [...w.timers]) if (t.at <= w.now && w.timers.has(id)) { if (t.every) t.at += t.every; else w.timers.delete(id); t.f(); }
      for (const f of w.frames.splice(0)) { w.looks++; f(w.now); }
    }
  };
  /// The layout is shown on this screen.
  w.show = (gauges) => { w.say({ type: 'layouts', layouts: [{ id: 'l', name: 'L', width: 800, height: 600, gauges }] }); w.say({ type: 'screens', screens: [{ id: '1', name: 'One', show: { kind: 'layout', id: 'l' } }], control: { enabled: true, allowed: true } }); };
  w.connect = (version = '0.6.0') => { const s = w.sockets.at(-1); s.readyState = 1; s.onopen(); w.say({ type: 'welcome', page: 'p', version }); };
  w.canvases = () => w.document.getElementById('stage').children;
  /// How often values were last asked for, a second; 0: not any more; undefined: never.
  w.values = () => { const m = w.sent.filter((x) => /subscribeData$/.test(x.type)).at(-1); return m && (m.maxHz ?? 0); };
  /// Commands to canvases, and looks at the pieces, in this time.
  w.during = (ms) => { const was = [w.calls, w.looks]; w.pass(ms); return { calls: w.calls - was[0], looks: w.looks - was[1] }; };
  return w;
}
const at = { x: 0, y: 0, w: 100, h: 100 };
const BEZEL = [{ id: 'p', type: 'panel', ...at, options: {} }, { id: 'l', type: 'label', ...at, options: { text: 'NAV' } }, { id: 'b', type: 'button', ...at, options: { text: 'ENT', event: 'H:X' } }, { id: 'k', type: 'knob', ...at, options: { outer: { inc: ['A'], dec: ['B'] }, push: ['C'] } }];
const LAMP = { id: 'c', type: 'component', ...at, options: { component: 'lamp', def: { width: 10, height: 10, areas: [], parts: [{ type: 'rect', x: 0, y: 0, w: 10, h: 10, fill: '#000', bind: { fill: { v: '[L:A]', map: [[0, '#000'], [1, '#fff']] } } }] } } };
const PLATE = { id: 'f', type: 'component', ...at, options: { component: 'plate', def: { width: 10, height: 10, areas: [], parts: [{ type: 'rect', x: 0, y: 0, w: 10, h: 10, fill: '#000' }] } } };
const DIAL = { id: 'd', type: 'dial', ...at, options: { var: 'rpm', max: 100 } };

test('the mouse wheel goes to a display that takes the mouse, a step for each notch', () => {
  const w = open(), zooms = () => w.sent.filter((m) => m.type === 'zoom');
  w.connect();
  w.show([{ id: 'g', type: 'glass', ...at, options: { display: 'efb' } }]);
  const turn = (wheelDeltaY, more) => w.page.fire('wheel', { wheelDeltaY, clientX: 50, clientY: 50, target: { closest: () => null }, ...more });
  const displays = (touch) => w.say({ type: 'displays', displays: [{ id: 'efb', touch }] });
  displays(false);
  turn(120);
  assert.equal(zooms().length, 0, 'it takes no mouse');
  displays(true);
  w.inPage(`frames.efb = { bmp: { width: 400, height: 800 } }; items[0].video = null`); // in the middle of the square, bars beside it
  turn(120);
  turn(-240, { clientY: 25 });
  assert.deepEqual(zooms().map((m) => [m.display, m.steps, m.x, m.y]), [['efb', 1, 0.5, 0.5], ['efb', -2, 0.5, 0.25]]);
  for (let i = 0; i < 5; i++) turn(30);
  assert.equal(zooms().length, 3, 'a touchpad: small parts make one notch');
  turn(120, { ctrlKey: true });
  turn(120, { defaultPrevented: true });
  turn(120, { target: { closest: () => ({}) } });
  turn(120, { clientX: 5000 });
  turn(120, { clientX: 10 });
  assert.equal(zooms().length, 3, 'browser zoom, a knob, a menu, beside it, the black bars');
  turn(90);
  turn(-120);
  assert.equal(zooms().at(-1).steps, -1, 'the other way: it starts again');
});

test('a page from before an update of the sim PC loads itself again, but never ends a full screen that people chose', () => {
  let loads = 0;
  const w = open({ location: { search: '?pc&screen=1', host: 'x', hostname: 'x', protocol: 'http:', pathname: '/view', href: 'http://x/view', reload: () => loads++ } });
  const again = (version) => { w.connect(version); return loads; };
  assert.equal(again('0.6.0'), 0, 'the version it came with');
  assert.equal(again('0.6.0'), 0, 'only a restart');
  w.document.fullscreenElement = {};
  assert.equal(again('0.6.1'), 0, 'full screen');
  w.document.fullscreenElement = null;
  assert.equal(again('0.6.1'), 1);
});

test('the screen of a tablet stays on while the sim runs, also without a display on it, and not longer', () => {
  const w = open(), sim = (connected) => w.say({ type: 'status', sim: { connected } });
  const stills = w.document.body.children, plays = () => stills.filter((v) => v.srcObject && !v.gone).length;
  w.connect(); w.show([DIAL]);
  assert.equal(plays(), 0, 'no sim');
  sim(true); assert.equal(plays(), 1);
  assert.ok(w.calls > w.tracks[0].calls, 'its picture is drawn after the stream began: an earlier one is not in it');
  sim(true); w.show([PLATE]); w.pass(500); assert.equal(stills.length, 1, 'once, whatever is shown');
  assert.equal(w.during(3000).calls, 0, 'nothing is drawn for it');
  w.say({ type: 'paused', paused: true }); assert.equal(plays(), 0, 'paused in Devices');
  w.say({ type: 'paused', paused: false }); assert.equal(plays(), 1);
  w.document.hidden = true; w.document.fire('visibilitychange'); assert.equal(plays(), 0, 'in the background');
  w.document.hidden = false; w.document.fire('visibilitychange'); assert.equal(plays(), 1);
  sim(false); assert.equal(plays(), 0, 'the sim is closed: the tablet may sleep');
  sim(true); w.sockets.at(-1).onclose(); assert.equal(plays(), 0, 'the sim PC is off');
  assert.ok(w.tracks.length === 4 && w.tracks.every((t) => !t.live), 'each stream was stopped');
  const own = open({ chrome: { webview: { postMessage() {}, addEventListener() {} } } });
  own.connect(); own.show([DIAL]); own.say({ type: 'status', sim: { connected: true } });
  assert.equal(own.tracks.length, 0, 'only in a web browser, not in our own windows on the sim PC');
});

test('a graphics chip that leaves rubbish in the shading: the processor draws bezels, plates and small pieces', () => {
  const GAUGE = { ...PLATE, id: 'g', options: { component: 'gauge', def: { ...PLATE.options.def, parts: [...PLATE.options.def.parts, ...LAMP.options.def.parts] } } };
  const tablet = (name) => {
    const w = open({ navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 10; K) Chrome/159.0.0.0' } }, name);
    w.connect(); w.show([...BEZEL, GAUGE, ...[PLATE, GAUGE, DIAL, { type: 'glass', ...at, options: {} }].map((g) => ({ ...g, id: g.id + 2, w: 200, h: 200 }))]); w.pass(2500);
    return { w, shown: w.canvases().map((cv) => w.drawn.find((d) => d.cv === cv).byProcessor) };
  };
  const bad = tablet('ANGLE (Qualcomm, Adreno (TM) 330, OpenGL ES 3.0)'), good = tablet('ANGLE (Qualcomm, Adreno (TM) 660, OpenGL ES 3.2)');
  assert.deepEqual(bad.shown, [true, true, true, true, true, true, false, false, false], 'bezels, small pieces and plates; not large dials and glass');
  assert.ok(!good.shown.some(Boolean), 'any other chip draws everything itself');
  for (const { w } of [bad, good]) assert.equal(w.during(3000).calls, 0, 'at rest');
  // From its second drawing on, what does not move is kept as a picture (under() in gauges.js): that one too.
  const four = { ...GAUGE, options: { component: 'four', def: { ...GAUGE.options.def, parts: [...Array(4).fill(PLATE.options.def.parts[0]), ...LAMP.options.def.parts] } } };
  const { w } = bad; w.show([four, DIAL]); w.drawn.length = 0;
  w.say({ type: 'dataVars', vars: ['[L:A]', 'rpm'] });
  for (const v of [0, 1, 0]) { w.say({ type: 'data', v: [v, 50 * v] }); w.pass(1500); }
  assert.ok(w.drawn.length === 4 && w.drawn.every((d) => d.byProcessor), `two pieces and a kept picture of each: ${w.drawn.map((d) => d.byProcessor)}`);
});

test('a screen that waits tells how to open its menu', () => {
  const w = open(), line = () => w.byId.get('msg').lastChild.textContent;
  assert.match(line(), /^Waiting for CockpitCast\nMenu: /);
  w.connect();
  w.say({ type: 'screens', screens: [{ id: '1', name: 'Left', show: { kind: 'waiting' } }] });
  assert.equal(line(), 'Waiting for a flight\nMenu: tap with two fingers, or right-click');
  w.say({ type: 'screens', screens: [{ id: '1', name: 'Left', show: { kind: 'layout', id: 'gone' } }] });
  assert.match(line(), /^Layout gone not found\nMenu: /);
  w.say({ type: 'paused', paused: true });
  assert.match(line(), /^Paused in CockpitCast on the sim PC\nMenu: /);
  const local = open({ chrome: { webview: { postMessage() {}, addEventListener() {} } } });
  assert.equal(local.byId.get('msg').lastChild.textContent, 'Waiting for CockpitCast', 'a screen on this PC has a menu of its own');
});

test('the screen list offers a Windows PC to start with its screens, but not in the windows that were started that way', () => {
  let w, went;
  const buttons = () => w.byId.get('panel').children[0].children.slice(2).map((b) => b.textContent);
  const list = (userAgent, search = '') => {
    w = open({ navigator: { userAgent }, history: { replaceState: (a, b, url) => (went = url) }, location: { search, host: 'x', hostname: 'x', protocol: 'http:', pathname: '/view', href: 'http://x/view' } });
    w.connect();
    w.say({ type: 'screens', screens: [{ id: '1', name: 'Left', show: { kind: 'waiting' } }] });
    return buttons();
  };
  assert.deepEqual(list('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'), ['Left', 'Start with this PC…']);
  w.inPage('showStart()');
  w.say({ type: 'screens', screens: [{ id: '1', name: 'Right', show: { kind: 'waiting' } }] });
  assert.deepEqual(buttons(), ['Download the file', 'Back'], 'the steps stay while the list of screens changes');
  w.inPage('showPicker()');
  w.say({ type: 'screens', screens: [{ id: '1', name: 'Centre', show: { kind: 'waiting' } }] });
  assert.deepEqual(buttons(), ['Centre', 'Start with this PC…'], 'the list follows again after Back');
  assert.deepEqual(list('Mozilla/5.0 (Linux; Android 11)'), ['Left']);
  assert.deepEqual(list('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', '?pc'), ['Left']);
  w.inPage("chooseScreen('1')");
  assert.equal(went, '/view?pc&screen=1', 'still such a window after the page is loaded again');
});

test('a screen where nothing changes sends no command to any canvas, and hardly looks at its pieces', () => {
  const w = open();
  w.connect(); w.show([...BEZEL, PLATE, LAMP, DIAL]);
  w.say({ type: 'dataVars', vars: ['rpm', '[L:A]'] });
  w.say({ type: 'data', v: [50, 0] });
  assert.ok(w.during(1000).calls > 50, 'drawn');
  w.pass(3000); // the values are old now: NO DATA
  const still = w.during(60000);
  assert.equal(still.calls, 0, 'also none that draws nothing: a browser keeps them all until the canvas is drawn');
  assert.ok(still.looks <= 130, `${still.looks} looks in a minute`);
});

test('what comes in is drawn at the next picture: a value, a finger, a picture lost; and old values say so', () => {
  const w = open();
  w.connect(); w.show([...BEZEL, DIAL]);
  w.say({ type: 'dataVars', vars: ['rpm'] });
  const tell = (v) => w.say({ type: 'data', v: [v] });
  tell(50); w.pass(1000); tell(50); w.pass(1200);
  tell(60); assert.ok(w.during(17).calls > 0, 'a value');
  tell(60); assert.equal(w.during(400).calls, 0, 'the same value');
  const [, , key, knob] = w.canvases(), touch = (el, type, more) => { w.page.fire(type, more); el.fire(type, more); };
  touch(key, 'pointerdown'); assert.ok(w.during(17).calls > 0, 'the key is lit');
  touch(key, 'pointerup'); tell(60); assert.ok(w.during(200).calls > 0, 'and dark again after a moment');
  w.pass(1230); tell(60);
  touch(knob, 'pointerdown'); w.pass(40); touch(knob, 'pointerup'); const selected = w.now; assert.ok(w.during(34).calls > 0, 'a knob is selected');
  for (let i = 0; i < 4; i++) { w.pass(1000); tell(60); }
  w.pass(selected + 4900 - w.now); tell(60); w.pass(60); assert.ok(w.during(80).calls > 0, 'and not any more 5 seconds later, at once');
  w.pass(3000);
  key.fire('contextrestored'); assert.ok(w.during(17).calls > 0, 'the graphics card lost it');
  tell(60); w.pass(100);
  assert.ok(w.during(2600).calls > 0, 'no values any more: NO DATA');
});

test('values are asked for often only by a screen that shows some, and not while it is hidden', () => {
  const w = open(), show = (...gauges) => { w.show(gauges); return w.values(); };
  w.connect();
  assert.equal(show(...BEZEL, PLATE), 2, 'a display in its bezel');
  assert.equal(show(...BEZEL, DIAL), 60);
  assert.equal(show(...BEZEL), 2);
  assert.equal(show(LAMP), 60);
  assert.deepEqual(w.sent.at(-1).vars, ['[L:A]']);
  w.document.hidden = true; w.document.fire('visibilitychange');
  assert.equal(w.values(), 0);
  w.document.hidden = false; w.document.fire('visibilitychange');
  assert.equal(w.values(), 60);
  // The host went away and came back: asked again, on the new connection.
  w.sockets.at(-1).readyState = 3; w.sockets.at(-1).onclose(); w.pass(1100);
  const before = w.sent.length;
  w.connect(); w.show([LAMP]);
  assert.equal(w.sent.slice(before).filter((m) => m.type === 'subscribeData').length, 1);
});

test('shown again after a time without values: no moment of NO DATA before they come', () => {
  const w = open(), texts = [];
  w.connect(); w.show([DIAL]);
  w.say({ type: 'dataVars', vars: ['rpm'] }); w.say({ type: 'data', v: [50] }); w.pass(100);
  w.document.hidden = true; w.document.fire('visibilitychange'); w.pass(60000);
  w.document.hidden = false; w.document.fire('visibilitychange');
  w.canvases()[0].getContext('2d').fillText = (s) => texts.push(s);
  w.pass(100); assert.deepEqual(texts, [], 'nothing is drawn yet');
  assert.equal(w.raw('rpm'), null, 'and a touch does not count on from what was true a minute ago');
  w.say({ type: 'data', v: [51] }); w.pass(34);
  assert.equal(w.raw('rpm'), 51);
  assert.ok(texts.length && !texts.includes('NO DATA'), String(texts));
  w.pass(3000); assert.ok(texts.includes('NO DATA'), 'but it says so when none come any more');
  // And none come at all (no flight): after a second.
  const none = open(), said = [];
  none.connect(); none.show([DIAL]);
  none.canvases()[0].getContext('2d').fillText = (s) => said.push(s);
  none.pass(1700); assert.ok(said.includes('NO DATA'));
});

test('turned to a page with gauges: they are drawn at the next picture, before the host has answered', () => {
  const w = open(), texts = [], tell = (v) => w.say({ type: 'data', v: [v] });
  w.connect(); w.show(BEZEL);
  w.say({ type: 'dataVars', vars: ['rpm'] });
  for (let i = 0; i < 20; i++) { tell(50); w.pass(500); }
  w.show([DIAL]);
  w.canvases()[0].getContext('2d').fillText = (s) => texts.push(s);
  w.pass(17); assert.ok(texts.length && !texts.includes('NO DATA'), String(texts));
  // A lamp there that is on is not shown dark until its value comes (nor for ever, when the sim does not know it).
  w.show([LAMP]); w.say({ type: 'dataVars', vars: ['rpm', '[L:A]'] });
  assert.equal(w.during(100).calls, 0);
  w.say({ type: 'data', v: [50, 1] }); assert.ok(w.during(17).calls > 0);
  w.show([BEZEL[0]]); w.pass(100); w.show([LAMP]); w.say({ type: 'dataErrors', errors: { '[L:A]': 'not known' } });
  assert.ok(w.during(100).calls > 0);
});

test('a page that is left gives back the memory of its canvases at once, kept pictures too', () => {
  const w = open(), made = w.inPage('document'), create = made.createElement, all = [];
  made.createElement = (t) => { const e = create(t); if (t === 'canvas') all.push(e); return e; };
  w.connect(); w.show([DIAL]); w.say({ type: 'dataVars', vars: ['rpm'] });
  for (const v of [10, 20, 30]) { w.say({ type: 'data', v: [v] }); w.pass(34); }
  assert.deepEqual(all.map((c) => c.width), [200, 200], 'the dial, and its face');
  w.show([]);
  assert.deepEqual(all.map((c) => c.width), [0, 0]);
});

test('a component that shows no value stays as it is when values start or stop', () => {
  const w = open();
  w.connect(); w.show([PLATE]); w.pass(100);
  w.say({ type: 'dataVars', vars: [] }); w.say({ type: 'data', v: [] });
  assert.equal(w.during(100).calls, 0, 'they start');
  assert.equal(w.during(4000).calls, 0, 'they stop');
});

test('a switch cover that closes by itself is shown closed at once', () => {
  const w = open(), cover = { type: 'choose', x: 0, y: 0, w: 10, h: 10, cover: true, tap: 'next', positions: [{ events: ['A'] }, { events: ['B'] }] };
  w.connect(); w.show([{ id: 'c', type: 'component', ...at, options: { def: { width: 10, height: 10, parts: PLATE.options.def.parts, areas: [cover] } } }]);
  w.pass(1000);
  const area = w.canvases().at(-1);
  w.pass(230);
  const opened = w.now;
  area.fire('pointerdown'); w.page.fire('pointerdown'); area.fire('pointerup'); w.pass(200);
  assert.ok(w.inPage('items')[0].lit.some((l) => l.how()), 'open');
  w.pass(opened + 4950 - w.now); assert.ok(w.during(80).calls > 0);
});

test('a picture that comes while the one before it is read is not lost: the newest is shown', async () => {
  const w = open(), frame = (n) => { const b = Buffer.alloc(26); b.write('CLF1'); b[20] = 3; b.write('pfd', 21); b[24] = n; return b.buffer.slice(b.byteOffset, b.byteOffset + 26); };
  w.connect();
  const onFrame = w.inPage('onFrame'), wait = () => new Promise((r) => setImmediate(r));
  onFrame(frame(1)); onFrame(frame(2)); onFrame(frame(3));
  assert.equal(w.decoded.length, 1);
  w.decoded[0]({ n: 1 }); await wait(); w.pass(60);
  assert.equal(w.decoded.length, 2, 'the last one, and not the one between');
  w.decoded[1]({ n: 3 }); await wait();
  assert.equal(w.inPage('frames').pfd.bmp.n, 3);
  w.pass(200); assert.equal(w.decoded.length, 2);
  // Decoded more slowly than they come: a newer one is taken, not the one kept as well.
  onFrame(frame(4)); onFrame(frame(5)); w.decoded[2]({ n: 4 }); await wait();
  onFrame(frame(6)); w.pass(200); w.decoded[3]({ n: 6 }); await wait(); w.pass(200);
  assert.equal(w.decoded.length, 4);
});
