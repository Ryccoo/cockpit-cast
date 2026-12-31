// The page of a screen in the browser (public/screen.html), in a browser of a few lines: what it does while nothing
// changes, and what it asks the host for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const file = (f) => fs.readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
const SCRIPTS = [...['kit', 'values', 'gauges', 'components', 'touch', 'two-fingers'].map((f) => [f, file(`${f}.js`)]), ['screen', file('screen.html').split('<script>')[1].split('</script>')[0]]];

/// Opens /view on screen 1. say(message): from the host; pass(ms): time goes by, 60 pictures a second.
function open() {
  const w = { now: 1000, calls: 0, looks: 0, sent: [], frames: [], timers: new Map(), byId: new Map(), sockets: [], n: 0 };
  class Target {
    on = {};
    addEventListener(type, f) { (this.on[type] ??= []).push(f); }
    removeEventListener() {}
    fire(type, more = {}) { for (const f of this.on[type] ?? []) f({ type, button: 0, buttons: 1, pointerId: 1, pointerType: 'touch', clientX: 5, clientY: 5, target: this, preventDefault() {}, stopPropagation() {}, ...more }); }
  }
  class Element extends Target {
    style = {}; dataset = {}; children = []; classList = { add() {}, remove() {}, toggle() {}, contains: () => false }; width = 300; height = 150;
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
    remove() {}
    setPointerCapture() {}
    getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; }
    // Counts every command, also one that draws nothing: a browser keeps those until the canvas is drawn.
    getContext() {
      return (this.ctx ??= new Proxy({}, {
        get: (t, k) => (k === 'canvas' ? this : k === 'measureText' ? () => (w.calls++, { width: 10, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop() {} }) : k in t ? t[k] : () => { w.calls++; }),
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
  });
  g.window = g; g.globalThis = g;
  for (const [name, code] of SCRIPTS) vm.runInContext(code, g, { filename: name });
  w.document = document; w.page = page;
  w.raw = (formula) => vm.runInContext('V', g).raw(formula);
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
  w.connect = () => { const s = w.sockets.at(-1); s.readyState = 1; s.onopen(); w.say({ type: 'welcome', page: 'p' }); };
  w.canvases = () => w.document.getElementById('stage').children;
  /// The last thing asked about values: 'subscribeData', 'unsubscribeData' or undefined.
  w.values = () => w.sent.filter((m) => /subscribeData$/.test(m.type)).at(-1)?.type;
  /// Commands to canvases, and looks at the pieces, in this time.
  w.during = (ms) => { const was = [w.calls, w.looks]; w.pass(ms); return { calls: w.calls - was[0], looks: w.looks - was[1] }; };
  return w;
}
const at = { x: 0, y: 0, w: 100, h: 100 };
const BEZEL = [{ id: 'p', type: 'panel', ...at, options: {} }, { id: 'l', type: 'label', ...at, options: { text: 'NAV' } }, { id: 'b', type: 'button', ...at, options: { text: 'ENT', event: 'H:X' } }, { id: 'k', type: 'knob', ...at, options: { outer: { inc: ['A'], dec: ['B'] }, push: ['C'] } }];
const LAMP = { id: 'c', type: 'component', ...at, options: { component: 'lamp', def: { width: 10, height: 10, areas: [], parts: [{ type: 'rect', x: 0, y: 0, w: 10, h: 10, fill: '#000', bind: { fill: { v: '[L:A]', map: [[0, '#000'], [1, '#fff']] } } }] } } };
const PLATE = { id: 'f', type: 'component', ...at, options: { component: 'plate', def: { width: 10, height: 10, areas: [], parts: [{ type: 'rect', x: 0, y: 0, w: 10, h: 10, fill: '#000' }] } } };
const DIAL = { id: 'd', type: 'dial', ...at, options: { var: 'rpm', max: 100 } };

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
  w.pass(1000); tell(60);
  touch(knob, 'pointerdown'); w.pass(40); touch(knob, 'pointerup'); assert.ok(w.during(34).calls > 0, 'a knob is selected');
  for (let i = 0; i < 4; i++) { w.pass(1000); tell(60); }
  assert.ok(w.during(2000).calls > 0, 'and not any more 5 seconds later');
  w.pass(3000);
  key.fire('contextrestored'); assert.ok(w.during(17).calls > 0, 'the graphics card lost it');
  tell(60); w.pass(100);
  assert.ok(w.during(2600).calls > 0, 'no values any more: NO DATA');
});

test('values are asked for only by a screen that shows some, and not while it is hidden', () => {
  const w = open(), show = (...gauges) => { w.show(gauges); return w.values(); };
  w.connect();
  assert.equal(show(...BEZEL, PLATE), undefined, 'a display in its bezel');
  assert.equal(show(...BEZEL, DIAL), 'subscribeData');
  assert.equal(show(...BEZEL), 'unsubscribeData');
  assert.equal(show(LAMP), 'subscribeData');
  assert.deepEqual(w.sent.at(-1).vars, ['[L:A]']);
  w.document.hidden = true; w.document.fire('visibilitychange');
  assert.equal(w.values(), 'unsubscribeData');
  w.document.hidden = false; w.document.fire('visibilitychange');
  assert.equal(w.values(), 'subscribeData');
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
