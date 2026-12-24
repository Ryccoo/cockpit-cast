// What a component's part shows or follows: a value from the sim, or a small formula of such values.
//
//   [GEAR HANDLE POSITION, bool]            a sim variable and its unit (an index is part of the name: GENERAL ENG RPM:2)
//   [L:SOME_SWITCH]                         an aircraft's own variable (L:), always a plain number
//   [B:SOME_SWITCH]                         the position of a control of the loaded aircraft (an input event)
//   {ias}                                   one of the gauges' ready values (simvars.mjs)
//   [GEAR LEFT POSITION, percent] > 99 && [L:LIGHTS_ON] == 1 ? 2 : 0
//
// Numbers only; true is 1 and false is 0. Operators: ?: || && == != < <= > >= + - * / % and ! -.
// Functions: abs min max round floor ceil clamp(x, low, high) mod(x, y). Nothing else: a formula cannot
// loop, store or call anything, so a component from somebody else is data, not a program. The host works
// formulas out (src/values.mjs); screens get the result under the formula's own text as the key. The component
// editor does it too, for its demo.
'use strict';
{
  // People write at most 400 characters (src/components.mjs); ready-made parts put a little around that.
  const MAX_FORMULA = 1000;
  const MAX_STEPS = 400; // parts of one formula
  const MAX_DEPTH = 32;
  const VAR_NAME = /^[A-Za-z0-9_ ]{1,120}(?::\d{1,3})?$/;
  const LOCAL_NAME = /^(?:L|B):[A-Za-z0-9_.:# -]{1,120}$/;
  const UNIT = /^[A-Za-z0-9_ /().^-]{1,40}$/;

  const FUNCTIONS = {
    abs: [1, Math.abs],
    round: [1, Math.round],
    floor: [1, Math.floor],
    ceil: [1, Math.ceil],
    min: [2, Math.min],
    max: [2, Math.max],
    clamp: [3, (v, lo, hi) => Math.max(lo, Math.min(hi, v))],
    // The remainder that is never negative: mod(-10, 360) is 350.
    mod: [2, (a, b) => (b ? ((a % b) + b) % b : 0)],
  };

  const BINARY = [
    { '||': (a, b) => (a() || b() ? 1 : 0) },
    { '&&': (a, b) => (a() && b() ? 1 : 0) },
    { '==': (a, b) => (same(a(), b()) ? 1 : 0), '!=': (a, b) => (same(a(), b()) ? 0 : 1) },
    { '<=': (a, b) => (a() <= b() ? 1 : 0), '>=': (a, b) => (a() >= b() ? 1 : 0), '<': (a, b) => (a() < b() ? 1 : 0), '>': (a, b) => (a() > b() ? 1 : 0) },
    { '+': (a, b) => a() + b(), '-': (a, b) => a() - b() },
    { '*': (a, b) => a() * b(), '/': (a, b) => { const d = b(); return d ? a() / d : 0; }, '%': (a, b) => { const d = b(); return d ? a() % d : 0; } },
  ];
  // Sim values are not exact (0.30000001): equal means nearly equal.
  const same = (a, b) => Math.abs(a - b) < 1e-6;

  /// One value from the sim: { key, kind: 'sim' | 'local' | 'input' | 'gauge', name, unit }. Throws when it is not one.
  function parseRef(inner) {
    const text = inner.trim();
    if (/^[LB]:/i.test(text)) {
      const name = text[0].toUpperCase() + text.slice(1);
      if (!LOCAL_NAME.test(name)) throw new Error(`"${text}" is not a name`);
      return { key: `[${name}]`, kind: name[0] === 'L' ? 'local' : 'input', name: name[0] === 'L' ? name : name.slice(2), unit: 'number' };
    }
    const comma = text.indexOf(',');
    const name = (comma < 0 ? text : text.slice(0, comma)).trim().replace(/^A:/i, '').toUpperCase();
    const unit = comma < 0 ? 'number' : text.slice(comma + 1).trim().toLowerCase();
    if (!VAR_NAME.test(name)) throw new Error(`"${name}" is not a sim variable's name`);
    if (!UNIT.test(unit)) throw new Error(`"${unit}" is not a unit`);
    return { key: `[${name}, ${unit}]`, kind: 'sim', name, unit };
  }

  /// A formula ready to work out: { refs, eval(read) }, read(key) => number. Throws with a message for people.
  /// known: the names of the gauges' values that are there (a Set); without it any name will do.
  function compile(text, known = null) {
    const src = String(text ?? '');
    if (!src.trim()) throw new Error('the value is empty');
    if (src.length > MAX_FORMULA) throw new Error(`the value is longer than ${MAX_FORMULA} characters`);
    const refs = new Map();
    let at = 0, steps = 0, depth = 0, read = () => 0;
    const space = () => { while (/\s/.test(src[at] ?? '')) at++; };
    const eat = (s) => { space(); if (!src.startsWith(s, at)) return false; at += s.length; return true; };
    const need = (s) => { if (!eat(s)) throw new Error(at >= src.length ? `"${s}" is missing at the end` : `"${s}" expected at "${src.slice(at, at + 12)}"`); };
    const step = (f) => { if (++steps > MAX_STEPS) throw new Error('the value is too long'); return f; };
    const deeper = (f) => { if (++depth > MAX_DEPTH) throw new Error('too many brackets inside each other'); const r = f(); depth--; return r; };

    const choice = () => deeper(() => {
      const cond = binary(0);
      if (!eat('?')) return cond;
      const yes = choice();
      need(':');
      const no = choice();
      return step(() => (cond() ? yes() : no()));
    });
    const binary = (level) => {
      if (level === BINARY.length) return unary();
      let left = binary(level + 1);
      for (;;) {
        space();
        const op = Object.keys(BINARY[level]).find((o) => src.startsWith(o, at));
        if (!op) return left;
        at += op.length;
        const f = BINARY[level][op], a = left, b = binary(level + 1);
        left = step(() => f(a, b));
      }
    };
    const unary = () => deeper(() => {
      space();
      if (src[at] === '!' && src[at + 1] !== '=') { at++; const a = unary(); return step(() => (a() ? 0 : 1)); }
      if (eat('-')) { const a = unary(); return step(() => -a()); }
      return atom();
    });
    const atom = () => {
      space();
      if (eat('(')) { const a = choice(); need(')'); return a; }
      if (src[at] === '[') {
        const end = src.indexOf(']', at);
        if (end < 0) throw new Error('"]" is missing');
        return ref(parseRef(src.slice(at + 1, end)), end);
      }
      if (src[at] === '{') {
        const end = src.indexOf('}', at);
        const name = end < 0 ? '' : src.slice(at + 1, end).trim();
        if (!/^[a-z0-9]+$/i.test(name) || (known && !known.has(name))) throw new Error(`"${name}" is not one of the gauges' values`);
        return ref({ key: name, kind: 'gauge', name, unit: '' }, end);
      }
      const number = /^(?:\d+\.?\d*|\.\d+)/.exec(src.slice(at));
      if (number) { at += number[0].length; const v = Number(number[0]); return step(() => v); }
      const word = /^[a-z]+/i.exec(src.slice(at));
      if (!word) throw new Error(at >= src.length ? 'the value stops too early' : `"${src.slice(at, at + 12)}" is not understood`);
      const name = word[0].toLowerCase();
      if (!Object.hasOwn(FUNCTIONS, name)) throw new Error(`"${word[0]}" is not understood (sim values go in square brackets)`);
      at += word[0].length;
      need('(');
      const [count, f] = FUNCTIONS[name], args = [];
      do args.push(choice()); while (eat(','));
      need(')');
      if (args.length !== count) throw new Error(`${name} needs ${count} value${count > 1 ? 's' : ''}`);
      return step(() => f(...args.map((a) => a())));
    };
    const ref = (r, end) => { at = end + 1; refs.set(r.key, r); return step(() => read(r.key)); };

    const root = choice();
    space();
    if (at < src.length) throw new Error(`"${src.slice(at, at + 12)}" is not understood`);
    return {
      refs: [...refs.values()],
      eval(from) {
        read = from;
        const v = root();
        return Number.isFinite(v) ? v : 0;
      },
    };
  }

  globalThis.CockpitValues = { compile, parseRef };
}
