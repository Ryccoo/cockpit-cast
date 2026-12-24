// The Community hook's touches (hook/src/cockpitcast-hook.js), run against a small imitation of a sim page:
// interactive instruments with one button each; and the EFB's pop-out, on an imitation of the EFB's page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SOURCE = fs.readFileSync(new URL('../../hook/src/cockpitcast-hook.js', import.meta.url), 'utf8');

function page({ interactive = true, efb = false } = {}) {
  const log = [];
  class El {
    constructor(tag, parent) {
      Object.assign(this, { tagName: tag.toUpperCase(), nodeType: 1, parentNode: null, children: [], attrs: {}, listeners: {}, isConnected: true });
      this.style = { setProperty() {} };
      parent?.appendChild(this);
    }
    appendChild(c) { c.parentNode = this; c.isConnected = true; this.children.push(c); return c; }
    removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; c.isConnected = false; return c; }
    getAttribute(n) { return this.attrs[n] ?? null; }
    setAttribute(n, v) { this.attrs[n] = String(v); }
    contains(n) { for (; n; n = n.parentNode) if (n === this) return true; return false; }
    closest(tag) { for (let n = this; n; n = n.parentNode) if (n.tagName === tag.toUpperCase()) return n; return null; }
    get onmousemove() { return this.drags ?? null; }
    get classList() { return { contains: (c) => this.cls === c }; }
    getBoundingClientRect() { return { left: 0, top: 0, right: 200, bottom: 100, width: 200, height: 100 }; }
    dispatchEvent(e) { if (e.type === 'wheel') log.push(`${this.name} wheel ${e.deltaY} ${e.clientX},${e.clientY}`); if (/mouse(down|up)|click/.test(e.type)) log.push(`${this.name} ${e.type}${e.type === 'click' || e.clientX < 0 ? '' : ` ${e.clientX},${e.clientY}`}`); }
  }
  const body = Object.assign(new El('body'), { name: 'body' });
  const inst = Object.assign(new El('test-gtc', body), { name: 'gtc', isInteractive: interactive });
  inst.attrs.url = 'coui://x/Pages/VCockpit/Instruments/test.html';
  const button = Object.assign(new El('button', inst), { name: 'button' });
  const inst2 = Object.assign(new El('other-gtc', body), { name: 'gtc2', isInteractive: true });
  inst2.attrs.url = 'coui://x/Pages/VCockpit/Instruments/other.html';
  const button2 = Object.assign(new El('button', inst2), { name: 'button2' });
  const timers = [null];
  const ctx = {
    clearTimeout: (id) => { delete timers[id]; }, setTimeout: (fn, ms) => { timers.push(fn); assert.ok(ms > 0); return timers.length - 1; },
    getComputedStyle: (n) => ({ overflowX: 'visible', overflowY: 'visible', ...n.css }),
    console, JSON, Date, requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    MouseEvent: class { constructor(type, o) { Object.assign(this, o, { type }); } },
    WheelEvent: class { constructor(type, o) { Object.assign(this, o, { type }); } },
    WebSocket: class { constructor() { ctx.socket = this; } send() {} },
    setInterval: (fn) => (ctx.tick = fn), innerWidth: 200, innerHeight: 100, devicePixelRatio: 1,
    location: { href: efb ? 'coui://html_ui/efb_ui/efb_os/efb_tablet.html' : 'coui://x/page.html', pathname: '/page.html' }, addEventListener() {},
    document: {
      body, readyState: 'complete', documentElement: body, styleSheets: [], createElement: (t) => new El(t),
      querySelectorAll: (q) => (q === '[url]' ? [inst, inst2] : []), querySelector: () => null, getElementById: () => null, elementFromPoint: () => ctx.under,
    },
  };
  ctx.window = ctx;
  ctx.under = button;
  vm.runInNewContext(SOURCE, ctx);
  const say = (m) => ctx.socket.onmessage({ data: JSON.stringify(m) });
  const table = () => say({ type: 'displays', table: { 'test-gtc': { id: 'gtc', px: [[1, 2, 3], [4, 5, 6]] }, 'other-gtc': { id: 'gtc2', px: [[1, 2, 3], [4, 5, 7]] }, 'efb-tablet:tablet': { id: 'efb', px: [[1, 2, 3], [4, 5, 8]] } } });
  ctx.tick();
  ctx.socket.onopen();
  table();
  ctx.tick();
  const touch = (kind, x = 0.5, y = 0.5) => say({ type: 'pointer', display: efb ? 'efb' : 'gtc', kind, x, y });
  const touch2 = (kind) => {
    ctx.under = button2;
    say({ type: 'pointer', display: 'gtc2', kind, x: 0.5, y: 0.5 });
    ctx.under = button;
  };
  const wait = () => { for (const i of Object.keys(timers)) { const fn = timers[i]; delete timers[i]; fn?.(); } };
  // A list around the button: 300 of content in 100, both ways if wide.
  const list = ({ wide = false } = {}) => {
    const l = Object.assign(new El('div', inst), { name: 'list', css: { overflowY: 'auto', overflowX: wide ? 'auto' : 'hidden' }, clientHeight: 100, scrollHeight: 300, clientWidth: 200, scrollWidth: 600, scrollTop: 50, scrollLeft: 50 });
    inst.removeChild(button);
    l.appendChild(button);
    return l;
  };
  return { ctx, log, table, say, button, button2, inst, touch, touch2, wait, list };
}

test('a tap: down, up and a click on the element under the finger', () => {
  const { log, touch } = page();
  touch('down', 0.25, 0.5);
  touch('up', 0.25, 0.5);
  assert.deepEqual(log, ['button mousedown 50,50', 'button mouseup 50,50', 'button click']);
});

test('a layout button reaches every instrument under #panel, once each, and nothing that is no event name', () => {
  const p = page(), got = [];
  const inst = (name, extra) => ({ onInteractionEvent: (a) => got.push(`${name} ${a}`), ...extra });
  p.ctx.document.getElementById = (id) => (id === 'panel' ? { children: [inst('pfd'), {}, inst('mfd'), inst('quiet', { urlConfig: { noEvent: true } })] } : null);
  p.say({ type: 'hEvent', name: 'AS1000_PFD_SOFTKEYS_3' });
  p.say({ type: 'hEvent', name: 'x(1); y' });
  assert.deepEqual(got, ['pfd AS1000_PFD_SOFTKEYS_3', 'mfd AS1000_PFD_SOFTKEYS_3']);
  assert.deepEqual(p.log, []);
});

test('a key event goes to the sim with its whole-number value', () => {
  const p = page(), set = [];
  p.ctx.SimVar = { SetSimVarValue: (...a) => set.push(a.join(' ')) };
  p.say({ type: 'kEvent', name: 'AP_ALT_VAR_INC', value: 1000.4 });
  assert.deepEqual(set, ['K:AP_ALT_VAR_INC number 1000']);
});

test('no function in the hook is declared twice: the second would silently replace the first', () => {
  const names = [...SOURCE.matchAll(/^  function (\w+)/gm)].map((m) => m[1]);
  assert.ok(names.length > 20);
  assert.deepEqual(names.filter((n, i) => names.indexOf(n) !== i), []);
});

test('an instrument that does not take the mouse in the cockpit gets nothing', () => {
  const { log, touch } = page({ interactive: false });
  touch('down');
  touch('up');
  assert.deepEqual(log, []);
});

test('the finger always comes off: a new display table meanwhile, nothing under it, cancelled, the host gone', () => {
  const lifted = {
    table: ({ table, touch }) => { table(); touch('up'); },
    nothing: ({ ctx, touch }) => { ctx.under = null; touch('up'); },
    cancel: ({ touch }) => touch('cancel'),
    'element gone': ({ inst, button, touch }) => { inst.removeChild(button); touch('cancel'); },
    'host gone': ({ ctx }) => ctx.socket.onclose(),
  };
  for (const [name, end] of Object.entries(lifted)) {
    const p = page();
    p.touch('down');
    end(p);
    assert.match(p.log.slice(1).join(), name === 'table' ? /^button mouseup .*,button click$/ : /^body mouseup$/, name);
  }
});

test('a WASM gauge hears of a cancelled finger on its own canvas', () => {
  const p = page();
  p.button.tagName = 'WASM-SIM-CANVAS';
  p.touch('down');
  p.touch('cancel');
  assert.deepEqual(p.log.slice(1), ['button mouseup']);
});

test('a list: a finger that moves along it scrolls it and presses nothing', () => {
  const p = page(), l = p.list();
  p.touch('down', 0.5, 0.8);
  p.touch('move', 0.5, 0.78); // a tremble
  assert.equal(l.scrollTop, 50);
  p.touch('move', 0.5, 0.7); // from here on it scrolls
  p.touch('move', 0.5, 0.4);
  assert.equal(l.scrollTop, 80); // 30 px of the finger, 30 px of the list
  p.touch('move', 0.9, 0.6); // back, and sideways: still this list
  assert.deepEqual([l.scrollTop, l.scrollLeft], [60, 50]);
  p.touch('up', 0.9, 0.5);
  p.wait();
  assert.equal(l.scrollTop, 70);
  assert.deepEqual(p.log, []);
  p.touch('down'); // and the next tap counts again
  p.touch('up');
  assert.deepEqual(p.log, ['button mousedown 100,50', 'button mouseup 100,50', 'button click']);
});

test('a list: a held finger presses; when it then scrolls, the press ends without a click', () => {
  const p = page(), l = p.list();
  p.touch('down');
  assert.deepEqual(p.log, []);
  p.wait();
  assert.deepEqual(p.log, ['button mousedown 100,50']);
  p.touch('up');
  assert.deepEqual(p.log.splice(0), ['button mousedown 100,50', 'button mouseup 100,50', 'button click']);
  p.touch('down');
  p.wait();
  p.touch('move', 0.5, 0.3);
  p.touch('move', 0.5, 0.1);
  p.touch('up', 0.5, 0.1);
  assert.equal(l.scrollTop, 70);
  assert.deepEqual(p.log, ['button mousedown 100,50', 'body mouseup']);
});

test('a list: across it is a drag for the page, unless the list also scrolls that way', () => {
  const p = page(), l = p.list();
  p.touch('down', 0.2, 0.5);
  p.touch('move', 0.4, 0.5);
  p.touch('move', 0.4, 0.9); // decided: it stays a drag
  p.touch('up', 0.6, 0.5);
  p.wait();
  assert.deepEqual(p.log, ['button mousedown 40,50', 'button mouseup 120,50', 'button click']);
  assert.deepEqual([l.scrollTop, l.scrollLeft], [50, 50]);
  const q = page(), wide = q.list({ wide: true });
  q.touch('down', 0.5, 0.5);
  q.touch('move', 0.4, 0.5);
  q.touch('up', 0.2, 0.5);
  assert.deepEqual([wide.scrollTop, wide.scrollLeft, q.log.length], [50, 90, 0]);
});

test('maps and sliders in a list, and lists that all fit, get the mouse as anywhere else', () => {
  const own = { map: (p) => { p.list(); p.button.drags = () => {}; }, slider: (p) => { p.list(); p.button.cls = 'slider'; }, 'all fits': (p) => { p.list().scrollHeight = 100; } };
  for (const [name, make] of Object.entries(own)) {
    const p = page();
    make(p);
    p.touch('down', 0.5, 0.5);
    assert.deepEqual(p.log, ['button mousedown 100,50'], name); // at once
    p.touch('move', 0.5, 0.1);
    p.touch('up', 0.5, 0.1);
    assert.deepEqual(p.log.slice(1), ['button mouseup 100,10', 'button click'], name);
  }
  const p = page(), l = p.list(); // a list that lies on top of a map
  p.inst.drags = () => {};
  p.touch('down', 0.5, 0.5);
  p.touch('move', 0.5, 0.3);
  p.touch('up', 0.5, 0.1);
  assert.deepEqual([l.scrollTop, p.log.length], [70, 0]);
});

test('the EFB: a press waits until the finger lifts, stays or moves, so two fingers and a scroll press nothing', () => {
  const tap = page({ efb: true });
  tap.touch('down');
  assert.deepEqual(tap.log, []);
  tap.touch('up');
  tap.wait();
  assert.deepEqual(tap.log, ['button mousedown 100,50', 'button mouseup 100,50', 'button click']);
  const hold = page({ efb: true });
  hold.touch('down');
  hold.wait();
  assert.deepEqual(hold.log, ['button mousedown 100,50']);
  hold.touch('up');
  assert.deepEqual(hold.log.slice(1), ['button mouseup 100,50', 'button click']);
  const drag = page({ efb: true });
  drag.touch('down', 0.5, 0.5);
  drag.touch('move', 0.5, 0.3);
  assert.deepEqual(drag.log, ['button mousedown 100,50']); // where the finger went down
  const pinch = page({ efb: true });
  pinch.touch('down');
  pinch.touch('cancel'); // the second finger
  pinch.wait();
  pinch.say({ type: 'zoom', display: 'efb', steps: 1, x: 0.5, y: 0.5 });
  assert.deepEqual(pinch.log, ['button wheel -100 100,50']);
});

test('the EFB: a map is pressed only to move it or by a tap, and a cancelled move ends on the map itself', () => {
  const kinds = { 'property handler': (b) => { b.drags = () => {}; }, canvas: (b) => { b.tagName = 'CANVAS'; }, 'large picture': (b) => { b.tagName = 'IMG'; } };
  for (const [name, make] of Object.entries(kinds)) {
    const p = page({ efb: true });
    make(p.button);
    p.touch('down', 0.5, 0.5);
    p.wait();
    p.touch('move', 0.51, 0.5); // a finger is never quite still
    assert.deepEqual(p.log, [], name);
    p.touch('move', 0.6, 0.5);
    assert.deepEqual(p.log, ['button mousedown 100,50'], name);
    p.touch('cancel');
    assert.deepEqual(p.log.slice(1), ['button mouseup'], name); // no click, and not on the body
    p.touch('down', 0.5, 0.5);
    p.touch('up', 0.5, 0.5);
    assert.deepEqual(p.log.slice(2), ['button mousedown 100,50', 'button mouseup 100,50', 'button click'], name);
  }
});

test('the EFB: a chart of any size stops moving when a second finger lands; an icon is a button', () => {
  const size = (b, w, h) => { b.tagName = 'IMG'; b.getBoundingClientRect = () => ({ left: 0, top: 0, right: w, bottom: h, width: w, height: h }); };
  const narrow = page({ efb: true }); // a page of 200x100
  size(narrow.button, 40, 100);
  narrow.touch('down', 0.5, 0.5);
  narrow.wait();
  assert.deepEqual(narrow.log, []);
  narrow.touch('move', 0.6, 0.5);
  narrow.touch('cancel');
  assert.deepEqual(narrow.log, ['button mousedown 100,50', 'button mouseup']);
  const icon = page({ efb: true });
  size(icon.button, 20, 20);
  icon.touch('down');
  icon.wait();
  icon.touch('cancel');
  assert.deepEqual(icon.log, ['button mousedown 100,50', 'body mouseup']); // not pressed
});

test('the EFB: what a waiting press removes gets no click', () => {
  const p = page({ efb: true });
  const send = p.button.dispatchEvent.bind(p.button);
  p.button.dispatchEvent = (e) => { send(e); if (e.type === 'mousedown') { p.inst.removeChild(p.button); p.ctx.under = p.inst; } };
  p.touch('down');
  p.touch('up');
  assert.deepEqual(p.log, ['button mousedown 100,50', 'gtc mouseup 100,50']);
});

test('a list: cancelled, the host gone or down again while the press waits: it never comes', () => {
  for (const end of [(p) => p.touch('cancel'), (p) => p.ctx.socket.onclose(), (p) => { p.ctx.under = null; p.touch('up'); }]) {
    const p = page();
    p.list();
    p.touch('down');
    end(p);
    p.wait();
    assert.deepEqual(p.log.filter((l) => !/body/.test(l)), []);
  }
  const p = page(), l = p.list();
  p.touch('down', 0.5, 0.5);
  p.touch('down', 0.5, 0.8); // the first "up" got lost
  p.touch('move', 0.5, 0.6);
  p.touch('up', 0.5, 0.5);
  p.wait();
  assert.deepEqual([l.scrollTop, p.log.length], [60, 0]);
});

test('two displays on one page, a finger on each: each gets its own click, or its own end', () => {
  const p = page();
  p.touch('down');
  p.touch2('down');
  p.touch('up');
  p.touch2('up');
  assert.deepEqual(p.log.filter((l) => /click/.test(l)), ['button click', 'button2 click']);
  const q = page();
  q.button.tagName = 'WASM-SIM-CANVAS';
  q.touch('down');
  q.touch2('down');
  q.touch('cancel');
  q.touch2('up');
  assert.deepEqual(q.log.slice(2), ['button mouseup', 'button2 mouseup 100,50', 'button2 click']);
});

test('two fingers that zoom: a wheel step each at that place, only where the mouse is taken', () => {
  const zoom = (o) => ({ type: 'zoom', display: 'gtc', steps: 1, x: 0.25, y: 0.5, ...o });
  const p = page();
  let moves = 0;
  const send = p.button.dispatchEvent.bind(p.button);
  p.button.dispatchEvent = (e) => { if (e.type === 'mousemove') moves++; send(e); };
  p.say(zoom({ steps: 2 }));
  p.say(zoom({ steps: -1, x: 1, y: 1 }));
  assert.equal(moves, 0); // only the EFB's maps need the mouse there first
  assert.deepEqual(p.log, ['button wheel -100 50,50', 'button wheel -100 50,50', 'button wheel 100 199,99']);
  for (const bad of [{ steps: 0 }, { steps: 1e9 }, { steps: 'x' }, { x: 2 }, { display: 'pfd' }]) p.say(zoom(bad));
  p.ctx.under = null;
  p.say(zoom());
  assert.equal(p.log.length, 3);
  const q = page({ interactive: false });
  q.say(zoom());
  assert.deepEqual(q.log, []);
});

// The EFB's page: only what the hook uses to pop it out. Returns what the hook reports to the host.
function efbPage() {
  let now = 1e12;
  const sim = {}, asked = [], reports = [];
  const body = { tagName: 'BODY', nodeType: 1, getBoundingClientRect: () => ({ left: 0, top: 0, right: 468, bottom: 696, width: 468, height: 696 }), children: [], style: {}, isConnected: true, getAttribute: () => null, appendChild() {}, contains: () => false };
  const ctx = {
    console, JSON, Date: class extends Date { static now() { return now; } }, requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    WebSocket: class { constructor() { ctx.socket = this; } send(m) { const j = JSON.parse(m); if (j.type === 'efb') reports.push([j.external, j.popped]); } },
    setInterval: (fn) => (ctx.tick = fn), innerWidth: 468, innerHeight: 696, devicePixelRatio: 1,
    Coherent: { on: (name, fn) => (sim[name] = fn), trigger: (name) => asked.push(name) }, engine: { trigger() {} },
    location: { href: 'coui://html_ui/efb_ui/efb_os/efb_tablet.html', pathname: '/efb_ui/efb_os/efb_tablet.html' }, addEventListener() {},
    document: { body, readyState: 'complete', documentElement: body, styleSheets: [], createElement: () => ({ style: { setProperty() {} }, children: [], appendChild() {} }), querySelectorAll: () => [], querySelector: () => null, getElementById: () => null },
  };
  ctx.window = ctx;
  vm.runInNewContext(SOURCE, ctx);
  ctx.tick();
  ctx.socket.onopen();
  ctx.tick();
  return { asked, reports, later: (ms) => { now += ms; ctx.tick(); }, efb: (m) => ctx.socket.onmessage({ data: JSON.stringify({ type: 'efb', ...m }) }), opened: (on) => sim.EXTERNALIZED(on) };
}

test('a pop-out that opens late is still ours; one the person opens is not', () => {
  const slow = efbPage();
  slow.efb({ popOut: true });
  assert.deepEqual(slow.asked, ['EXTERNALIZE']);
  slow.later(8000);
  slow.opened(true);
  assert.deepEqual(slow.reports.at(-1), [true, true]);
  slow.opened(false); // closed by the person: stays closed
  slow.later(8000);
  assert.deepEqual(slow.reports.at(-1), [false, false]);
  assert.equal(slow.asked.length, 1);
  slow.opened(true); // and opened by the person: theirs
  assert.deepEqual(slow.reports.at(-1), [true, false]);
});

test('a pop-out that never opened: one the person opens later is theirs; asked again only after that time', () => {
  const p = efbPage();
  p.efb({ popOut: true });
  p.efb({ popOut: false });
  p.efb({ popOut: true }); // a second request could open a second window
  p.later(5000);
  assert.equal(p.asked.length, 1);
  p.efb({ popOut: false });
  p.later(12000);
  p.opened(true);
  assert.deepEqual(p.reports.at(-1), [true, false]);
  const q = efbPage(); // not wanted any more when it opens: still ours, so the host closes it
  q.efb({ popOut: true });
  q.efb({ popOut: false });
  q.later(4000);
  q.opened(true);
  assert.deepEqual(q.reports.at(-1), [true, true]);
  q.opened(false);
  q.efb({ popOut: true });
  assert.equal(q.asked.length, 2);
  const r = efbPage();
  r.efb({ popOut: true });
  r.efb({ popOut: false });
  r.efb({ popOut: true });
  r.later(16000); // the first request is lost: ask again
  assert.equal(r.asked.length, 2);
});
