// Any value of the sim, for components (values.mjs), and what a press may set (control.mjs). Beside the
// gauges' fixed list in sim.mjs. Everything here uses sim.mjs's SimConnect connection.
//
//   sim variables, L: variables   read every frame, sent by the sim only when they change
//   input events (B:)             the controls of the loaded aircraft: its switches, levers and knobs, with the
//                                 position each is in. Known only once the aircraft is loaded, and other ones
//                                 for each aircraft.
//
// Events: 'errors' (which values the sim does not know changed), 'ready' (the aircraft's controls are known), 'fitted' (fitted
// changed), 'recorded' (record(): { kind, name, key, value, was }).

import { EventEmitter } from 'node:events';
import { EventFlag, RawBuffer, SimConnectConstants, SimConnectDataType, SimConnectPeriod, DataRequestFlag } from 'node-simconnect';
import { SWITCH_VARS } from './commonVars.mjs';
import { parseRef } from './values.mjs';
import { makeLog } from './log.mjs';

const log = makeLog('sim-values');
const USER = SimConnectConstants.OBJECT_ID_USER;
const REQ_INPUTS = 900;
const FIRST_ID = 1000; // of data definitions and requests, one per value
const FIRST_EVENT = 5000; // of client events (K:)
const FIRST_GET = 1_000_000; // of requests for a control's position
const LIST_AGAIN_MS = [4000, 15_000]; // some aircraft add controls a while after loading
const CHECK_MS = 2000; // a control's position is asked for this often too, in case a change was not told
const FRESH_MS = 400; // a position set this recently counts, though the sim has not told it yet

const near = (a, b) => Math.abs(a - b) < 1e-6;
const applyOp = (e, now) => (e.op === 'set' ? e.value : e.op === 'add' ? now + e.value : now ? 0 : 1);

// What the loaded aircraft has: { aircraft, controls: the names of its controls, all: no more of them will come }.
const NOTHING = { aircraft: null, controls: new Set(), all: false };

export class SimValues extends EventEmitter {
  constructor() {
    super();
    this.handle = null;
    this.wanted = new Map(); // key -> ref
    this.results = new Map(); // key -> number
    this.problems = new Map(); // key -> why the sim gives no value
    this.recordWanted = false;
    this.aircraft = null; // which one is loaded
    this.fitted = NOTHING; // and what it has: unlike inputs, not forgotten when the same aircraft starts another flight
    this.reset();
  }

  reset() {
    this.reads = new Map(); // key -> id
    this.byId = new Map(); // id -> key
    this.sends = new Map(); // SimConnect send id -> what it was about
    this.inputs = new Map(); // control -> its hash
    this.hashes = new Map(); // hash -> control
    this.gets = new Map(); // request id -> { name, then }
    this.setAt = new Map(); // key -> { value, at }
    this.asking = new Map(); // key -> { ops, at, write }: what waits for the sim to say where it stands
    this.lastList = false;
    this.events = new Map(); // key event -> client event id
    this.unknownEvents = new Set();
    this.lastKeySend = -1;
    this.sets = new Map(); // SimConnect send id -> the control it set, the last ones
    this.refused = new Set(); // controls that did not take a position (told once)
    this.locals = new Map(); // L: variable -> definition id, for writing
    this.nextId = FIRST_ID;
    this.nextGet = FIRST_GET;
    this.recording = null;
    for (const t of this.timers ?? []) clearTimeout(t);
    this.timers = [];
  }

  /// A new SimConnect connection.
  attach(handle) {
    this.reset();
    this.handle = handle;
    handle.on('inputEventsList', (l) => this.onInputs(l));
    handle.on('subscribeInputEvent', (e) => this.onInput(this.hashes.get(e.inputEventIdHash), e.value));
    handle.on('getInputEvent', (e) => {
      const get = this.gets.get(e.requestID);
      this.gets.delete(e.requestID);
      if (!get) return;
      this.onInput(get.name, e.value, true);
      if (typeof e.value === 'number') get.then?.(e.value);
    });
    this.checkTimer = setInterval(() => this.checkInputs(), CHECK_MS);
    for (const ref of this.wanted.values()) this.startRead(ref);
    if (this.recordWanted) this.startRecording();
  }

  detach() {
    clearInterval(this.checkTimer);
    this.handle = null;
    this.results.clear();
    this.reset();
    this.fit(NOTHING);
    this.setProblems(() => this.problems.clear());
  }

  /// Another aircraft, or its flight started: its controls are other ones.
  aircraftChanged(aircraft = this.aircraft) {
    this.aircraft = aircraft;
    if (!this.handle) return;
    if (aircraft !== this.fitted.aircraft) this.fit({ ...NOTHING, aircraft });
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
    this.inputs.clear();
    this.hashes.clear();
    this.gets.clear();
    this.asking.clear();
    this.setAt.clear();
    // (The other values are told only when they change: what was seen of them stays.)
    for (const key of [...(this.recording?.seen.keys() ?? [])]) if (key.startsWith('[B:')) this.recording.seen.delete(key);
    for (const ref of this.wanted.values()) if (ref.kind === 'input') this.results.delete(ref.key);
    this.listInputs();
    for (const ms of LIST_AGAIN_MS) this.timers.push(setTimeout(() => this.listInputs(ms === LIST_AGAIN_MS.at(-1)), ms));
  }

  listInputs(last = false) {
    this.lastList = last;
    this.handle?.enumerateInputEvents(REQ_INPUTS);
  }

  onInputs(list) {
    const added = [];
    for (const e of list.inputEventDescriptors) {
      if (this.inputs.has(e.name)) continue;
      this.inputs.set(e.name, e.inputEventIdHash);
      this.hashes.set(e.inputEventIdHash, e.name);
      added.push(e.name);
    }
    for (const name of added) {
      if (this.wanted.has(`[B:${name}]`)) this.startInput(name);
      else if (this.recording) this.getInput(name);
    }
    if (added.length) log.info(`the aircraft has ${this.inputs.size} controls`);
    this.setProblems(() => {
      for (const ref of this.wanted.values()) {
        if (ref.kind !== 'input') continue;
        if (this.inputs.has(ref.name)) this.problems.delete(ref.key);
        else if (this.lastList) this.problems.set(ref.key, `this aircraft has no control "${ref.name}"`);
      }
    });
    const { aircraft, controls, all } = this.fitted, last = this.lastList;
    const now = new Set([...(last ? [] : controls), ...this.inputs.keys()]);
    if (now.size !== controls.size || [...now].some((name) => !controls.has(name)) || (last && !all)) this.fit({ aircraft, controls: now, all: all || last });
    if (added.length) this.emit('ready');
  }

  fit(now) {
    this.fitted = now;
    this.emit('fitted');
  }

  // ---- reading ----

  /// The values wanted now (refs of values.mjs): starts and stops reading them.
  setWanted(refs) {
    const now = new Map(refs.map((r) => [r.key, r]));
    for (const [key, ref] of this.wanted) {
      if (now.has(key)) continue;
      this.wanted.delete(key);
      this.results.delete(key);
      this.problems.delete(key);
      this.stopRead(ref);
    }
    for (const [key, ref] of now) {
      if (this.wanted.has(key)) continue;
      this.wanted.set(key, ref);
      if (this.handle) this.startRead(ref);
    }
  }

  value(key) {
    return this.results.get(key);
  }

  error(key) {
    return this.problems.get(key) ?? null;
  }

  startRead(ref) {
    if (ref.kind === 'input') return this.startInput(ref.name);
    const id = this.nextId++;
    this.reads.set(ref.key, id);
    this.byId.set(id, ref.key);
    this.sends.set(this.handle.addToDataDefinition(id, ref.name, ref.unit, SimConnectDataType.FLOAT64), { key: ref.key });
    this.sends.set(this.handle.requestDataOnSimObject(id, id, USER, SimConnectPeriod.VISUAL_FRAME, DataRequestFlag.DATA_REQUEST_FLAG_CHANGED), { key: ref.key });
  }

  startInput(name) {
    const hash = this.inputs.get(name);
    if (hash === undefined) {
      if (this.lastList) this.setProblems(() => this.problems.set(`[B:${name}]`, `this aircraft has no control "${name}"`));
      return;
    }
    if (!this.recording) this.handle.subscribeInputEvent(hash);
    this.getInput(name);
  }

  stopRead(ref) {
    if (!this.handle) return;
    if (ref.kind === 'input') {
      if (this.inputs.has(ref.name) && !this.recording) this.handle.unsubscribeInputEvent(this.inputs.get(ref.name));
      return;
    }
    const id = this.reads.get(ref.key);
    if (id === undefined) return;
    this.reads.delete(ref.key);
    this.byId.delete(id);
    for (const [send, about] of this.sends) if (about.key === ref.key) this.sends.delete(send);
    this.handle.requestDataOnSimObject(id, id, USER, SimConnectPeriod.NEVER);
    this.handle.clearDataDefinition(id);
  }

  getInput(name, then = null) {
    const id = this.nextGet++;
    this.gets.set(id, { name, then, at: Date.now() });
    this.handle.getInputEvent(id, this.inputs.get(name));
  }

  checkInputs() {
    for (const [id, g] of this.gets) if (Date.now() - g.at > CHECK_MS) this.gets.delete(id); // answers that never came
    for (const [key, a] of this.asking) {
      if (Date.now() - a.at <= CHECK_MS) continue;
      // Where it stands stays unknown: only what does not need it is done.
      const from = a.ops.findIndex((e) => e.op === 'set');
      if (from < 0) this.asking.delete(key);
      else this.answered(key, 0, from);
    }
    for (const ref of this.wanted.values()) if (ref.kind === 'input' && this.inputs.has(ref.name)) this.getInput(ref.name);
  }

  /// Data from the sim; true when it was for one of these values.
  onData(d) {
    const key = this.byId.get(d.requestID);
    if (key === undefined) return d.requestID >= FIRST_ID; // stopped a moment ago
    const value = d.data.readFloat64();
    if (key.then) {
      this.byId.delete(d.requestID);
      key.then(value);
    } else if (typeof key === 'string') this.results.set(key, value);
    else this.record('value', key.record, value);
    return true;
  }

  /// A control's position. asked: the answer to a question, else the sim told a change.
  onInput(name, value) {
    if (name === undefined || typeof value !== 'number') return;
    const key = `[B:${name}]`;
    if (this.wanted.has(key)) this.results.set(key, value);
    if (this.recording) this.record('control', { name, key }, value);
  }

  /// true when the exception was about one of these values or events.
  onException(ex) {
    if (ex.sendId === this.lastKeySend) return true; // a key event it did not know: told below
    const control = this.sets.get(ex.sendId);
    if (control) {
      if (!this.refused.has(control)) log.warn(`the aircraft refused a position for its control ${control}: maybe it cannot be set, or only to other positions`);
      this.refused.add(control);
      return true;
    }
    const about = this.sends.get(ex.sendId);
    if (!about) return false;
    if (about.key) {
      if (!this.problems.has(about.key)) this.setProblems(() => this.problems.set(about.key, 'the sim does not know this value (check the name and the unit)'));
    } else {
      log.warn(`the sim does not know ${about.event}`);
      this.unknownEvents.add(about.event);
    }
    return true;
  }

  setProblems(change) {
    const before = JSON.stringify([...this.problems]);
    change();
    if (JSON.stringify([...this.problems]) !== before) this.emit('errors');
  }

  // ---- setting (a person pressed something) ----
  // Each returns null when it went to the sim, else why not, for people.

  /// A control of the aircraft: { name, op, value } (cockpit-events.js).
  setInput(e) {
    if (!this.handle || !this.inputs.size) return NOT_READY;
    const hash = this.inputs.get(e.name);
    if (hash === undefined) return this.lastList ? `This aircraft has no control "${e.name}".` : NOT_READY; // (some come a while after loading)
    this.change(`[B:${e.name}]`, e, (v) => this.sent(this.handle?.setInputEvent(hash, v), e.name), (then) => this.getInput(e.name, then));
    return null;
  }

  sent(sendId, control) {
    this.sets.set(sendId, control);
    if (this.sets.size > 100) this.sets.delete(this.sets.keys().next().value);
  }

  /// An aircraft's own variable (L:).
  setLocal(e) {
    if (!this.handle) return NOT_READY;
    let id = this.locals.get(e.name);
    if (id === undefined) {
      this.locals.set(e.name, (id = this.nextId++));
      this.handle.addToDataDefinition(id, `L:${e.name}`, 'number', SimConnectDataType.FLOAT64);
    }
    this.change(`[L:${e.name}]`, e, (v) => {
      const buffer = new RawBuffer(8);
      buffer.writeFloat64(v);
      this.handle?.setDataOnSimObject(id, USER, { buffer, arrayCount: 0, tagged: false });
    }, (then) => {
      const req = this.nextId++;
      this.byId.set(req, { then });
      this.handle.requestDataOnSimObject(req, id, USER, SimConnectPeriod.ONCE);
    });
    return null;
  }

  // "Set" goes out at once. "Add" and "switch over" need the position now: the one just set (a knob turned
  // fast is ahead of the sim's answers), the one a screen shows, or else the sim is asked.
  // What comes while it is asked waits for the answer too, and is done in order: the letting go after the press.
  change(key, e, write, ask) {
    const waiting = this.asking.get(key);
    if (waiting) return void waiting.ops.push(e);
    const last = this.setAt.get(key);
    const mine = { ops: [e], at: Date.now(), write };
    this.asking.set(key, mine);
    if (e.op === 'set') return this.answered(key, 0);
    if (last && Date.now() - last.at < FRESH_MS) return this.answered(key, last.value);
    if (this.results.has(key)) return this.answered(key, this.results.get(key));
    ask((now) => { if (this.asking.get(key) === mine) this.answered(key, now); }); // (not an answer to an earlier question)
  }

  answered(key, now, from = 0) {
    const a = this.asking.get(key);
    this.asking.delete(key);
    for (const e of a?.ops.slice(from) ?? []) {
      now = applyOp(e, now);
      this.setAt.set(key, { value: now, at: Date.now() });
      a.write(now);
    }
  }

  /// A key event of the sim, with up to five numbers.
  keyEvent(name, values = []) {
    if (!this.handle) return NOT_READY;
    if (this.unknownEvents.has(name)) return `The sim does not know the key event "${name}".`;
    let id = this.events.get(name);
    if (id === undefined) {
      this.events.set(name, (id = FIRST_EVENT + (this.nextEvent = (this.nextEvent ?? 0) + 1)));
      this.sends.set(this.handle.mapClientEventToSimEvent(id, name), { event: name });
    }
    // Highest priority; a negative number goes as SimConnect's unsigned one.
    this.lastKeySend = this.handle.transmitClientEventEx(USER, id, 1, EventFlag.EVENT_FLAG_GROUPID_IS_PRIORITY, ...values.map((v) => v >>> 0));
    return null;
  }

  // ---- finding a switch by moving it in the cockpit (the editor) ----

  /// The aircraft's controls: [{ name, value }] (value: null when not known).
  controls() {
    return [...this.inputs.keys()].sort().map((name) => ({ name, value: this.results.get(`[B:${name}]`) ?? this.recording?.seen?.get(`[B:${name}]`) ?? null }));
  }

  /// While on: 'recorded' for each control, and each common on/off or stepped sim value, that changes.
  setRecording(on) {
    if (on === this.recordWanted) return;
    this.recordWanted = on;
    if (!this.handle) return;
    if (on) this.startRecording();
    else this.stopRecording();
  }

  startRecording() {
    this.recording = { seen: new Map(), ids: [] };
    this.handle.subscribeInputEvent(0n); // all of them
    for (const name of this.inputs.keys()) this.getInput(name);
    for (const v of SWITCH_VARS) {
      const ref = parseRef(`${v.name}, ${v.unit}`), id = this.nextId++;
      this.recording.ids.push(id);
      this.byId.set(id, { record: { name: v.label, key: ref.key } });
      this.sends.set(this.handle.addToDataDefinition(id, ref.name, ref.unit, SimConnectDataType.FLOAT64), { event: ref.key });
      this.handle.requestDataOnSimObject(id, id, USER, SimConnectPeriod.VISUAL_FRAME, DataRequestFlag.DATA_REQUEST_FLAG_CHANGED);
    }
  }

  stopRecording() {
    const { ids } = this.recording;
    this.recording = null;
    this.handle.unsubscribeInputEvent(0n);
    for (const id of ids) {
      this.byId.delete(id);
      this.handle.requestDataOnSimObject(id, id, USER, SimConnectPeriod.NEVER);
      this.handle.clearDataDefinition(id);
    }
    // "All" ended the single subscriptions too: start those that are shown again.
    for (const ref of this.wanted.values()) if (ref.kind === 'input' && this.inputs.has(ref.name)) this.handle.subscribeInputEvent(this.inputs.get(ref.name));
  }

  record(kind, { name, key }, value) {
    const seen = this.recording?.seen;
    if (!seen) return;
    const was = seen.get(key);
    seen.set(key, value);
    // The first value only says where it stands. (HANDLING_FLAPS is told every frame without a change.)
    if (was !== undefined && !near(was, value)) this.emit('recorded', { kind, name, key, value, was });
  }
}

export const NOT_READY = 'The sim is not ready: no flight is loaded, or the aircraft is still loading.';
