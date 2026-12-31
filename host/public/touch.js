// What a finger does on a knob and on the touch areas of components (docs/components.md): for screens in the
// browser (screen.html) and for "Try it" in the component editor (designer.js).
// KEEP IN SYNC with the display app: client/lib/bezel.dart (knobs) and client/lib/components.dart (areas).
'use strict';
{
  // A knob: drag up (or right) turns right and down (or left) turns left, one click per KNOB_STEP pixels (a
  // drag follows the direction it first moved in, so diagonals do not cancel out); a long press pushes; the mouse wheel turns. A tap selects it (its ring turns green): then a drag anywhere
  // that is not a key turns it, so a knob at the screen's edge has room. Tapping it again switches a dual
  // knob's ring (a single knob: deselects); it is deselected 5 s after it was last used (turned or touched). Settings › Knobs
  // changes these (opts, from the host with the screens list).
  const KNOB_STEP = 18, LONG_PRESS_MS = 500, SLOP = 8;
  const REPEAT_AFTER_MS = 400, SLIDE_MS = 60, CHOSEN_MS = 700, COVER_MS = 5000;

  // A drag that turns a knob (see bezel.dart's _TurnDrag): move(x, y) gives the clicks to send now, positive
  // right. It follows the direction it first moved in, up/down or left/right.
  function turnDrag(x0, y0) {
    let vertical = null, steps = 0;
    return {
      x: x0, y: y0, at: performance.now(),
      get moved() { return vertical !== null; },
      move(x, y) {
        const dy = y0 - y, dx = x - x0;
        if (vertical === null) {
          if (Math.max(Math.abs(dy), Math.abs(dx)) < SLOP) return 0;
          vertical = Math.abs(dy) >= Math.abs(dx);
        }
        const now = Math.trunc((vertical ? dy : dx) / KNOB_STEP), n = now - steps;
        steps = now;
        return n;
      },
    };
  }
  const repeat = (n, f) => { for (let i = 0; i < Math.abs(n); i++) f(Math.sign(n)); };

  /// The touch of one page. send(message): to the host; raw(formula): the value now, not smoothed; id(): a name for
  /// this page, so that what one page holds is not let go by another; changed(): something looks different with no finger
  /// on it (a knob is deselected, a cover closes).
  function create({ send, raw, id, changed = () => {} }) {
    // All events of one touch in one message: it counts as one press, so that four levers on a slider move together.
    const press = (events) => { const all = [].concat(events ?? []).filter(Boolean); if (all.length) send(all.length > 1 ? { type: 'press', events: all } : { type: 'press', event: all[0] }); };
    const touch = {
      opts: { holdSeconds: 5, dragAnywhere: true, tapDeselects: true },
      selected: null, // the knob selected: { st, turn, timer }
      fingers: 0,     // fingers on knobs now: while one turns a knob, a drag elsewhere turns nothing
      press, keep, clear, knob, areas,
    };
    function keep() {
      if (!touch.selected) return;
      clearTimeout(touch.selected.timer);
      if (touch.opts.holdSeconds > 0) touch.selected.timer = setTimeout(clear, touch.opts.holdSeconds * 1000);
    }
    function select(st, turn) {
      if (touch.selected?.st !== st) { clear(); touch.selected = { st, turn }; st.selected = true; }
      keep();
    }
    function clear() {
      if (!touch.selected) return;
      clearTimeout(touch.selected.timer);
      touch.selected.st.selected = false;
      touch.selected = null;
      changed();
    }
    /// el is a knob with the events o: { outer: { inc, dec }, inner?, push? }. st: { ring, outer, inner, pushed, selected },
    /// kept when it is drawn again. Returns what ends a finger on it.
    function knob(el, o, st) {
      const turn = (dir) => {
        const r = st.ring === 'inner' && o.inner ? o.inner : o.outer;
        const ev = dir > 0 ? r?.inc : r?.dec;
        if (!ev?.length) return;
        press(ev);
        st[st.ring === 'inner' && o.inner ? 'inner' : 'outer'] += dir * (Math.PI / 12);
      };
      let down = null;
      // Only the first finger counts: a second one would move the starting point and send stray turns.
      el.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || down) return;
        el.setPointerCapture(e.pointerId);
        down = Object.assign(turnDrag(e.clientX, e.clientY), { id: e.pointerId, pushed: false });
        touch.fingers++;
        down.timer = setTimeout(() => {
          if (!down || down.moved || !o.push) return;
          down.pushed = true;
          press(o.push);
          st.pushed = true;
          setTimeout(() => (st.pushed = false), 200);
        }, LONG_PRESS_MS);
      });
      el.addEventListener('pointermove', (e) => {
        if (!down || e.pointerId !== down.id || down.pushed) return;
        const was = down.moved, n = down.move(e.clientX, e.clientY);
        if (!down.moved) return;
        if (!was) { select(st, turn); clearTimeout(down.timer); } // turning it on the knob selects it too
        keep();
        repeat(n, turn);
      });
      const up = (e) => {
        if (!down || e.pointerId !== down.id) return;
        clearTimeout(down.timer);
        if (!down.moved && !down.pushed) {
          if (!st.selected) select(st, turn);
          else if (o.inner) { st.ring = st.ring === 'inner' ? 'outer' : 'inner'; keep(); }
          else if (touch.opts.tapDeselects) clear();
          else keep();
        }
        down = null;
        touch.fingers--;
      };
      el.addEventListener('pointerup', up);
      // Cancelled by the system (palm rejection, a gesture): not a tap.
      const stop = () => {
        if (!down) return;
        clearTimeout(down.timer);
        down = null;
        touch.fingers--;
      };
      el.addEventListener('pointercancel', (e) => { if (down && e.pointerId === down.id) stop(); });
      el.addEventListener('wheel', (e) => { e.preventDefault(); turn(e.deltaY < 0 ? 1 : -1); }, { passive: false });
      return stop; // the layout is drawn again: a finger on this knob ends here (no push later)
    }

    /// Puts the touch areas of a component on the page, over its drawing: in parent, the component's corner at (x, y),
    /// k pixels to one of its own units. key: its name on this page; states: key -> the state of a knob, kept here.
    /// Returns { lit, stop }: the areas a finger works now, for draw(), and what ends every finger on them.
    function areas(parent, def, { x, y, k, key, states }) {
      const lit = [], stops = [];
      def.areas.forEach((a, i) => {
        const el = document.createElement('div'), box = CockpitComponents.touched(a, def.width, def.height);
        el.className = 'area';
        el.dataset.press = '1';
        Object.assign(el.style, { left: x + box.x * k + 'px', top: y + box.y * k + 'px', width: box.w * k + 'px', height: box.h * k + 'px' });
        parent.appendChild(el);
        const name = `${key}/${i}`;
        if (a.type === 'turn') {
          const st = states.get(name) ?? { ring: 'outer', outer: 0, inner: 0, pushed: false };
          states.set(name, st);
          const inner = a.incInner?.length || a.decInner?.length;
          lit.push({ area: a, how: () => (st.pushed ? 'pressed' : !st.selected ? null : inner ? st.ring : 'selected') });
          stops.push(knob(el, { outer: { inc: a.inc, dec: a.dec }, inner: inner ? { inc: a.incInner, dec: a.decInner } : undefined, push: a.push?.length ? a.push : undefined }, st));
          return;
        }
        // One finger at a time on an area; more areas can have one each.
        const st = { until: 0, down: null }, act = AREA[a.type]?.(a, `${id()}/${name}`);
        lit.push({ area: box, how: () => (st.down || performance.now() < st.until ? 'pressed' : act?.open?.() ? 'selected' : null), open: act?.open });
        if (!act) return;
        el.addEventListener('pointerdown', (e) => {
          if (e.button !== 0 || st.down) return;
          el.setPointerCapture(e.pointerId);
          const b = el.getBoundingClientRect();
          st.down = { id: e.pointerId, x: e.clientX, y: e.clientY };
          st.until = performance.now() + 150;
          act.down(box.x + (e.clientX - b.left) / k, box.y + (e.clientY - b.top) / k);
        });
        el.addEventListener('pointermove', (e) => { if (st.down?.id === e.pointerId) act.move?.((e.clientX - st.down.x) / k, (e.clientY - st.down.y) / k); });
        const end = () => { if (st.down) { st.down = null; act.up?.(); } };
        for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(n, (e) => { if (st.down?.id === e.pointerId) end(); });
        stops.push(end); // the layout is drawn again: what is held is let go
      });
      return { lit, stop: () => { for (const stop of stops) stop(); } };
    }
    // What a finger does on each kind of area: down(x, y) and move(dx, dy) in the component's own units, up().
    const AREA = {
      press(a, name) {
        let timer = null;
        return {
          down() {
            if (a.release?.length) return send({ type: 'hold', id: name, down: a.events ?? [], up: a.release });
            press(a.events);
            // Held: again and again, after a moment.
            if (a.repeat > 0) timer = setTimeout(() => { timer = setInterval(() => press(a.events), Math.max(50, a.repeat)); }, REPEAT_AFTER_MS);
          },
          up() {
            clearTimeout(timer);
            clearInterval(timer);
            if (a.release?.length) send({ type: 'release', id: name });
          },
        };
      },
      choose(a) {
        let last = null; // the position just asked for: counts until the sim has had time to tell it
        let open = 0, at = null; // until when the cover is open; where the finger went down, while it can pull
        const ask = (i) => { last = { i, at: performance.now() }; press(a.positions[i].events); };
        return {
          open: () => performance.now() < open,
          down(x, y) {
            at = null;
            const just = last && performance.now() - last.at < CHOSEN_MS, value = a.value && !just ? raw(a.value) : null;
            // Nobody knows where it is: "the next one" could be any.
            if (a.value && !just && value === null && (a.tap === 'next' || a.tap === 'updown')) return;
            const now = just || !a.value ? last?.i ?? -1 : value === null ? -1 : CockpitComponents.positionOf(a, value);
            const i = CockpitComponents.choose(a, now, x, y);
            if (i < 0 || (i === now && a.tap === 'updown')) return;
            // In its first position the switch is under its cover: one tap opens that, the next one switches.
            const closed = a.cover && now <= 0 && !this.open();
            open = closed ? performance.now() + COVER_MS : 0;
            if (closed) setTimeout(changed, COVER_MS);
            if (closed) return;
            at = [x, y];
            ask(i);
          },
          move(dx, dy) {
            const i = at ? CockpitComponents.pulled(a, last.i, at[0] + dx, at[1] + dy) : null;
            if (at && i !== last.i) ask(i);
          },
        };
      },
      slide(a) {
        let from = 0, value = null, sent = null, at = 0, timer = null, left = null;
        const out = () => {
          timer = null;
          if (value === null || value === sent) return;
          sent = value;
          at = performance.now();
          press((a.events ?? []).map((e) => CockpitComponents.eventWith(e, value)));
        };
        return {
          down() {
            from = a.value ? raw(a.value) : left ?? a.min ?? 0;
            value = sent = null;
          },
          move(dx, dy) {
            if (from === null) return; // nobody knows where it is: it would jump
            left = value = CockpitComponents.slide(a, from, dx, dy);
            if (!timer) timer = setTimeout(out, Math.max(0, SLIDE_MS - (performance.now() - at)));
          },
          up() { clearTimeout(timer); out(); }, // where the finger left it
        };
      },
    };
    return touch;
  }

  globalThis.CockpitTouch = { create, turnDrag, repeat };
}
