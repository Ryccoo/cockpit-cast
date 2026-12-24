// What a control on a CockpitCast screen may send to the sim: an event name, never code. Used by the host
// (src/control.mjs, which refuses anything else) and by the editor (to mark a wrong name while typing).
//
//   AS1000_PFD_SOFTKEYS_3        H-event: a key of a cockpit display
//   K:AP_ALT_VAR_INC:1000        a key event of the sim, with up to five whole numbers
//   CC:NOSE_UP                   CockpitCast's own (control.mjs)
//   B:DEICE_AIRFRAME_1:1         a control of the loaded aircraft (an "input event") set to a position;
//   B:...:+=5  B:...:-=5  B:...:!     moved by a number; switched between 0 and 1
//   L:SOME_SWITCH:2              an aircraft's own variable, with the same forms as B:
'use strict';
{
  const H_EVENT = /^[A-Za-z0-9_:.#-]{1,80}$/;
  const KEY_EVENT = /^K:([A-Z0-9_]{1,60})((?::-?\d{1,10}){0,5})$/;
  const SET = /^([BL]):([A-Za-z0-9_.:# -]{1,120}):(?:(\+=|-=)?(-?\d{1,10}(?:\.\d{1,6})?)|!)$/;

  /// { kind: 'H' | 'K' | 'CC' | 'B' | 'L', name, values?, op?, value? }, or null when it is not an event.
  function parse(text) {
    if (typeof text !== 'string') return null;
    if (/^[BL]:/.test(text)) {
      const m = SET.exec(text);
      if (!m) return null;
      if (m[4] === undefined) return { kind: m[1], name: m[2], op: 'toggle' };
      return { kind: m[1], name: m[2], op: m[3] ? 'add' : 'set', value: m[3] === '-=' ? -Number(m[4]) : Number(m[4]) };
    }
    if (text.startsWith('K:')) {
      const m = KEY_EVENT.exec(text);
      return m && { kind: 'K', name: m[1], values: m[2] ? m[2].slice(1).split(':').map(Number) : [] };
    }
    if (!H_EVENT.test(text)) return null;
    return { kind: text.startsWith('CC:') ? 'CC' : 'H', name: text };
  }

  globalThis.CockpitEvents = { parse };
}
