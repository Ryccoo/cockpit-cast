// Two fingers on a screen (screen.html). A tap with two fingers opens the menu, the same everywhere: on
// glass, on layouts, on a screen that waits. Two fingers that move are a pinch: they zoom the display under
// them, in steps like a mouse wheel (the EFB's maps and charts zoom that way in the sim). Neither presses
// anything in the cockpit. Keys and knobs keep their fingers: with one of those, each finger counts for itself.
// The same rules are in client/lib/two_fingers.dart and screens/src/two_fingers.h: change all three.
'use strict';
{
  const TOGETHER_MS = 350; // the second finger down within this
  const TAP_MS = 1000;     // both up again within this
  const SLOP = 20;         // moved further: a pinch, not a tap
  const STEP = 1.4;        // fingers this much further apart: one step (about what a step does to the EFB's map)
  const NEAR = 80;         // fingers closer than this count as this far apart: a small tremble is no zoom

  globalThis.TwoFingers = class {
    constructor() { this.clear(); }

    /// No finger is down.
    clear() {
      this.fingers = new Map(); // id -> { x, y, x0, y0 }
      // 'none': each finger for itself. 'one': the first, a second may join. 'two': both down.
      // 'lifting': one of them is up. 'over': no tap and no zoom any more, until all are up.
      this.state = 'none';
    }

    /// These fingers are two together (or were, until all are up): they press nothing.
    get active() { return this.state === 'two' || this.state === 'lifting' || this.state === 'over'; }

    /// A finger comes down; onKey: on a key or knob. True: it makes two, so the first one lets go now.
    down(id, x, y, t, onKey = false) {
      this.fingers.delete(id); // its "up" got lost
      if (!this.fingers.size) { this.state = onKey ? 'none' : 'one'; this.firstAt = t; }
      this.fingers.set(id, { x, y, x0: x, y0: y });
      if (this.fingers.size === 1) return false;
      if (this.state === 'one' && !onKey && t - this.firstAt < TOGETHER_MS) {
        this.state = 'two';
        this.tap = true;
        this.gap = this.apart();
        const [a, b] = [...this.fingers.values()];
        this.middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        return true;
      }
      this.state = this.active ? 'over' : 'none';
      return false;
    }

    /// Returns the steps to zoom now: more than 0 in, less than 0 out.
    move(id, x, y) {
      const f = this.fingers.get(id);
      if (!f) return 0;
      f.x = x;
      f.y = y;
      if (this.state !== 'two') return 0;
      if (Math.hypot(x - f.x0, y - f.y0) > SLOP) this.tap = false;
      const now = this.apart();
      let n = 0;
      for (; now >= this.gap * STEP; n++) this.gap *= STEP;
      for (; now <= this.gap / STEP; n--) this.gap /= STEP;
      if (n) this.tap = false;
      return n;
    }

    /// True: that was the last finger of a tap with two.
    up(id, t) {
      if (!this.fingers.delete(id)) return false;
      if (this.state === 'two') this.state = 'lifting';
      if (this.fingers.size) return false;
      const menu = this.state === 'lifting' && this.tap && t - this.firstAt < TAP_MS;
      this.state = 'none';
      return menu;
    }

    /// The system took the finger (a palm, a gesture of its own).
    cancel(id) {
      if (!this.fingers.delete(id)) return;
      this.state = this.fingers.size && this.active ? 'over' : 'none';
    }

    apart() {
      const [a, b] = [...this.fingers.values()];
      return Math.max(NEAR, Math.hypot(a.x - b.x, a.y - b.y));
    }
  };
}
