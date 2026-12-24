// The values components show (values.mjs): which formulas each connection wants, which sim values those need,
// and the results, worked out at most once per sample of the sim whatever the number of screens.
// The source (simValues.mjs, or fakeData.mjs) reads the sim values: setWanted(refs), value(key), error(key).

import { compile } from './values.mjs';
import { SIMVARS } from './simvars.mjs';
import { makeLog } from './log.mjs';

const log = makeLog('values');
export const MAX_PER_CLIENT = 1024; // formulas (a switch has four to six)
export const MAX_READS = 800; // sim values read at a time, for all screens together (SimConnect takes 1000)
const LARGEST = 1e15; // a screen gets no larger number (JSON has no Infinity)
const INDEX = new Map(SIMVARS.map((v, i) => [v.key, i]));

export class ValueHub {
  constructor(source) {
    this.source = source;
    this.clients = new Map(); // connection -> its formulas
    this.formulas = new Map(); // formula -> { refs, eval }
    this.results = new Map();
    this.leftOut = new Set(); // sim values over MAX_READS
    this.gauges = [];
    this.read = (key) => (INDEX.has(key) ? this.gauges[INDEX.get(key)] : this.source.value(key)) ?? 0;
  }

  /// What this connection shows from now on. Returns { vars: the formulas that work, errors: { formula: why } }.
  want(c, formulas) {
    const vars = [], errors = {};
    for (const f of new Set(Array.isArray(formulas) ? formulas.slice(0, 4000) : [])) {
      if (typeof f !== 'string') continue;
      try {
        if (vars.length >= MAX_PER_CLIENT) throw new Error(`more than ${MAX_PER_CLIENT} values on one screen`);
        if (!this.formulas.has(f)) this.formulas.set(f, compile(f));
        vars.push(f);
      } catch (e) {
        errors[f.slice(0, 400)] = e.message;
      }
    }
    this.clients.set(c, vars);
    return { vars, errors };
  }

  drop(c) {
    this.clients.delete(c);
  }

  /// Read from the sim what the connections need now. active(c): not paused, and it wants data. Returns whether
  /// errors() may have changed.
  update(active = () => true) {
    const refs = new Map(), used = new Set();
    for (const [c, vars] of this.clients) {
      for (const f of vars) {
        used.add(f);
        if (active(c)) for (const r of this.formulas.get(f).refs) if (r.kind !== 'gauge') refs.set(r.key, r);
      }
    }
    for (const f of this.formulas.keys()) if (!used.has(f)) this.formulas.delete(f);
    const before = [...this.leftOut].join();
    this.leftOut = new Set([...refs.keys()].slice(MAX_READS));
    const changed = [...this.leftOut].join() !== before;
    if (changed && this.leftOut.size) log.warn(`${refs.size} sim values are wanted; only the first ${MAX_READS} are read`);
    this.source.setWanted([...refs.values()].slice(0, MAX_READS));
    return changed;
  }

  /// A new sample from the sim.
  frame(gauges) {
    this.gauges = gauges;
    this.results.clear();
  }

  get(formula) {
    let v = this.results.get(formula);
    if (v === undefined) {
      v = this.formulas.get(formula)?.eval(this.read) ?? 0;
      this.results.set(formula, (v = Number.isFinite(v) ? Math.max(-LARGEST, Math.min(LARGEST, v)) : 0));
    }
    return v;
  }

  /// What the sim said about this connection's values: { formula: why } for those it does not know.
  errors(c) {
    const out = {};
    for (const f of this.clients.get(c) ?? []) {
      const why = this.formulas.get(f).refs.map((r) => (r.kind === 'gauge' ? null : this.leftOut.has(r.key) ? `more than ${MAX_READS} values of the sim on all screens together` : this.source.error(r.key))).find(Boolean);
      if (why) out[f] = why;
    }
    return out;
  }
}
