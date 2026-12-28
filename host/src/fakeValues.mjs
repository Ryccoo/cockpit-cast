// simValues.mjs without the sim (COCKPITCAST_FAKE_DATA=1): a cockpit with a few controls that keep the position
// they are put in, for testing components and the editor. L:TEST_AIRCRAFT:1 loads another aircraft, one without any
// controls for its lights; :0 the first one again.

import { EventEmitter } from 'node:events';
import { COMMON_VARS } from './commonVars.mjs';

const CONTROLS = { DEICE_AIRFRAME_1: 0, DEICE_PITOT_1: 0, ENGINE_MAGNETO_1: 3, FUEL_SELECTOR_1: 1, HANDLING_FLAPS: 0, LANDING_GEAR_GEAR: 1, LANDING_GEAR_PARKINGBRAKE: 100, LIGHTING_BEACON_1: 1, LIGHTING_LANDING_1: 0, LIGHTING_NAV_0: 1, LIGHTING_STROBE_0: 1, LIGHTING_TAXI_1: 0 };
// Key events that put a value in these sim variables: K:GEAR_SET:1 -> [GEAR HANDLE POSITION, bool].
const KEYS = new Map(COMMON_VARS.filter((v) => v.set?.endsWith(':{}')).map((v) => [v.set.slice(2, -3), { key: `[${v.name}, ${v.unit}]`, scale: v.scale ?? 1 }]));
const START = { '[GEAR HANDLE POSITION, bool]': 1, '[GEAR CENTER POSITION, percent]': 100, '[GEAR LEFT POSITION, percent]': 100, '[GEAR RIGHT POSITION, percent]': 100, '[FUEL TANK SELECTOR:1, enum]': 1, '[BRAKE PARKING POSITION, bool]': 1 };

export class FakeValues extends EventEmitter {
  constructor() {
    super();
    this.now = new Map(Object.entries(START));
    for (const [name, v] of Object.entries(CONTROLS)) this.now.set(`[B:${name}]`, v);
    this.wanted = [];
    this.recording = false;
    this.load(0);
  }

  load(n) {
    this.fitted = { aircraft: n ? 'test_other' : 'test_aircraft', controls: new Set(Object.keys(CONTROLS).filter((name) => !n || !name.startsWith('LIGHTING_'))), all: true };
    this.emit('fitted');
  }

  setWanted(refs) { this.wanted = refs; }
  value(key) { return this.now.get(key) ?? 0; }
  error(key) {
    const control = /^\[B:(.*)\]$/.exec(key)?.[1];
    return control && !this.fitted.controls.has(control) ? `this aircraft has no control "${control}"` : null;
  }

  put(key, name, kind, { op, value }) {
    const was = this.value(key), v = op === 'set' ? value : op === 'add' ? was + value : was ? 0 : 1;
    this.now.set(key, v);
    if (this.recording && v !== was) this.emit('recorded', { kind, name, key, value: v, was });
    return null;
  }
  setInput(e) { return this.fitted.controls.has(e.name) ? this.put(`[B:${e.name}]`, e.name, 'control', e) : `This aircraft has no control "${e.name}".`; }
  setLocal(e) {
    if (e.name === 'TEST_AIRCRAFT') this.load(e.value);
    return this.put(`[L:${e.name}]`, e.name, 'value', e);
  }
  keyEvent(name, values = []) {
    const k = KEYS.get(name);
    return k ? this.put(k.key, name, 'value', { op: 'set', value: (values[0] ?? 0) / k.scale }) : null;
  }

  controls() { return [...this.fitted.controls].sort().map((name) => ({ name, value: this.value(`[B:${name}]`) })); }
  setRecording(on) { this.recording = on; }
}
