// SimConnect monitor: is the sim running, is a flight loaded, is it paused, which aircraft.
// Drives DLL injection (via liveSince) and supplies gauge data: while setDataWanted(60), the
// variables in simvars.mjs are read every visual frame and emitted as 'data' (array in SIMVARS order).
// Any other value, and what a press sets: simValues.mjs (this.values).
// The autopilot's vertical mode is always followed (apMode()): the NOSE UP / NOSE DN keys depend on it.

import { EventEmitter } from 'node:events';
import { open, Protocol, SimConnectConstants, SimConnectDataType, SimConnectPeriod, DataRequestFlag } from 'node-simconnect';
import { SIMVARS } from './simvars.mjs';
import { SimValues } from './simValues.mjs';
import { aircraftProfile } from './aircraft.mjs';
import { makeLog } from './log.mjs';

const log = makeLog('sim');

const EV_SIM = 1;
const EV_PAUSE = 2;
const EV_AIRCRAFT = 3;
const REQ_SIM = 10;
const REQ_AIRCRAFT = 11;
const RETRY_MS = 5000;
const DEF_GAUGES = 20;
const REQ_GAUGES = 20;
const DEF_TITLE = 21;
const REQ_TITLE = 21;
const DEF_AP = 22;
const REQ_AP = 22;
// Engines 2 to 4 have a definition of their own: what the sim may say about an engine that is not there cannot disturb
// the other gauges. Sent only when something changes: never in an aircraft with one engine.
const DEF_ENGINES = 23;
const REQ_ENGINES = 23;
const FIRST_ENGINE = SIMVARS.filter((v) => !v.engine), OTHER_ENGINES = SIMVARS.filter((v) => v.engine);
const BY_KEY = new Map(SIMVARS.map((v) => [v.key, v]));
// Autopilot vertical modes, in this order (bools). The G1000's autopilot keeps these up to date.
const AP_VARS = [['vs', 'AUTOPILOT VERTICAL HOLD'], ['flc', 'AUTOPILOT FLIGHT LEVEL CHANGE'], ['pitch', 'AUTOPILOT PITCH HOLD']];

export class SimMonitor extends EventEmitter {
  constructor() {
    super();
    // aircraft: the aircraft's folder name (the key for per-aircraft settings); title: its name in the
    // sim (TITLE, e.g. "Cessna Skyhawk G1000 Asobo"), read once per aircraft, null until known.
    this.state = { connected: false, inFlight: false, paused: false, aircraft: null, title: null, liveSince: null };
    this.handle = null;
    this.stopped = false;
    this.lastError = null;
    this.dataWanted = 0;
    this.dataRequested = 0;
    this.defSendIds = new Map(); // SimConnect send id -> simvar, to name bad variables in exceptions
    this.dataCount = 0;
    this.engines = new Map(); // simvar of engine 2 to 4 -> its last value
    this.unknown = new Set(); // simvars this sim does not know: it leaves them out of what it sends
    this.ap = null; // { vs, flc, pitch } while connected
    this.values = new SimValues();
    this.loaded = false; // a file name came (AircraftLoaded), and no title since
    this.titleBefore = null; // of the aircraft before this one
  }

  /// The autopilot's active vertical mode: { vs, flc, pitch } (booleans), or null when not known.
  apMode() {
    return this.state.connected ? this.ap : null;
  }

  start() {
    this.connect();
  }

  async connect() {
    if (this.stopped) return;
    try {
      const { recvOpen, handle } = await open('CockpitCast', Protocol.KittyHawk);
      this.handle = handle;
      this.lastError = null;
      log.info(`connected to ${recvOpen.applicationName}`);
      this.set({ connected: true });

      handle.on('event', (e) => this.onEvent(e));
      handle.on('eventFilename', (e) => {
        if (e.clientEventId !== EV_AIRCRAFT) return;
        this.loaded = true;
        this.setAircraft(shortAircraft(e.fileName));
      });
      handle.on('systemState', (s) => this.onSystemState(s));
      handle.on('exception', (ex) => {
        if (this.values.onException(ex)) return;
        this.onException(ex);
      });
      handle.on('simObjectData', (d) => {
        if (d.requestID === REQ_TITLE) return this.onTitle(d.data.readString256().trim());
        if (d.requestID === REQ_AP) {
          const ap = {};
          for (const [key] of AP_VARS) ap[key] = d.data.readFloat64() !== 0;
          this.ap = ap;
          return;
        }
        if (d.requestID === REQ_ENGINES) return this.onEngines(d.data);
        if (this.values.onData(d) || d.requestID !== REQ_GAUGES) return;
        this.onGauges(d.data);
      });
      handle.on('quit', () => this.onDisconnect('sim quit'));
      handle.on('close', () => this.onDisconnect('connection closed'));
      handle.on('error', (err) => this.onDisconnect(`error: ${err.message}`));

      handle.subscribeToSystemEvent(EV_SIM, 'Sim');
      handle.subscribeToSystemEvent(EV_PAUSE, 'Pause');
      handle.subscribeToSystemEvent(EV_AIRCRAFT, 'AircraftLoaded');
      handle.requestSystemState(REQ_SIM, 'Sim');
      handle.requestSystemState(REQ_AIRCRAFT, 'AircraftLoaded');

      handle.addToDataDefinition(DEF_TITLE, 'TITLE', null, SimConnectDataType.STRING256);
      for (const [, name] of AP_VARS) handle.addToDataDefinition(DEF_AP, name, 'bool', SimConnectDataType.FLOAT64);
      // Every frame, but sent only when a mode changes: a press right after a mode change sees the new mode.
      this.ap = null;
      handle.requestDataOnSimObject(REQ_AP, DEF_AP, SimConnectConstants.OBJECT_ID_USER, SimConnectPeriod.VISUAL_FRAME, DataRequestFlag.DATA_REQUEST_FLAG_CHANGED);
      this.defineGauges(handle);
      this.dataRequested = 0;
      this.updateDataRequest();
      this.values.attach(handle);
    } catch (err) {
      const msg = err?.message || err?.code || 'MSFS is not running';
      if (msg !== this.lastError) log.info(`sim not reachable (${msg}); retrying every ${RETRY_MS / 1000}s`);
      this.lastError = msg;
      setTimeout(() => this.connect(), RETRY_MS);
    }
  }

  /// Tells the sim which values the gauges need. Nothing of an earlier connection counts: another sim knows other ones.
  defineGauges(handle) {
    this.defSendIds.clear();
    this.engines.clear();
    this.unknown.clear();
    for (const v of SIMVARS) {
      const id = handle.addToDataDefinition(v.engine ? DEF_ENGINES : DEF_GAUGES, v.name, v.unit, SimConnectDataType.FLOAT64);
      this.defSendIds.set(id, v);
    }
  }

  /// How often to read the gauge variables: 60: every frame (some client is showing gauges); 2: now and then; 0: never.
  setDataWanted(hz) {
    this.dataWanted = hz;
    this.updateDataRequest();
  }

  updateDataRequest() {
    const want = this.state.connected ? this.dataWanted : 0;
    if (!this.handle || want === this.dataRequested) return;
    const period = want ? SimConnectPeriod.VISUAL_FRAME : SimConnectPeriod.NEVER;
    const skip = want > 2 ? 0 : 14; // frames between two readings: about 2 a second at 30
    this.handle.requestDataOnSimObject(REQ_GAUGES, DEF_GAUGES, SimConnectConstants.OBJECT_ID_USER, period, 0, 0, skip);
    this.handle.requestDataOnSimObject(REQ_ENGINES, DEF_ENGINES, SimConnectConstants.OBJECT_ID_USER, period, DataRequestFlag.DATA_REQUEST_FLAG_CHANGED, 0, skip);
    this.dataRequested = want;
    log.info(want ? `gauge data on (${SIMVARS.length} variables, ${skip ? 'now and then' : 'every frame'})` : 'gauge data off');
  }

  onException(ex) {
    const v = this.defSendIds.get(ex.sendId);
    if (v) this.unknown.add(v);
    log.warn(`SimConnect exception ${ex.exception} (send ${ex.sendId})${v ? ` for ${v.name} [${v.unit}]: its gauges show 0` : ''}`);
  }

  /// The values of this list that the sim sends: those it does not know have no place in the data, and the next one follows.
  read(list, data, into) {
    for (const v of list) if (!this.unknown.has(v)) into.set(v, data.readFloat64());
  }

  onGauges(data) {
    const values = new Map(this.engines), read = (key) => values.get(BY_KEY.get(key)) ?? 0;
    this.read(FIRST_ENGINE, data, values);
    this.dataCount++;
    this.emit('data', SIMVARS.map((v) => (v.from ? v.from(values.get(v) ?? 0, read) : values.get(v) ?? 0)));
  }

  onEngines(data) {
    this.read(OTHER_ENGINES, data, this.engines);
  }

  onEvent(e) {
    if (e.clientEventId === EV_SIM) this.setInFlight(e.data === 1);
    else if (e.clientEventId === EV_PAUSE) this.setPaused(e.data === 1);
  }

  onSystemState(s) {
    if (s.requestID === REQ_SIM) this.setInFlight(s.dataInteger === 1);
    else if (s.requestID === REQ_AIRCRAFT && s.dataString) this.setAircraft(shortAircraft(s.dataString));
  }

  setAircraft(aircraft) {
    if (aircraft !== this.state.aircraft) {
      this.titleBefore = this.state.aircraft && this.state.title;
      this.set({ aircraft, title: null });
    }
    this.values.aircraftChanged(aircraft);
    this.requestTitle();
  }

  /// The sim tells the title of the next aircraft some seconds before its file name: until that comes (`loaded`), another
  /// title is not the one of this aircraft. The other way round, the title of the aircraft before is not taken, unless the
  /// flight runs when the file name comes: then it was this one's title from the start (CockpitCast started while it was loading).
  onTitle(title) {
    const { title: known } = this.state;
    if (!title || (known ? !this.loaded : title === this.titleBefore && !(this.loaded && this.state.inFlight))) return;
    if (this.state.inFlight) this.loaded = false; // (before the flight starts it may still be the title before)
    if (title !== known) this.set({ title });
  }

  // The user aircraft's TITLE, once (again when a flight starts: right after loading it may not exist yet).
  requestTitle() {
    this.handle?.requestDataOnSimObject(REQ_TITLE, DEF_TITLE, SimConnectConstants.OBJECT_ID_USER, SimConnectPeriod.ONCE);
  }

  setInFlight(inFlight) {
    if (inFlight === this.state.inFlight) return;
    log.info(inFlight ? 'flight running' : 'flight stopped (menu or loading)');
    this.set({ inFlight });
    if (inFlight) {
      this.handle?.requestSystemState(REQ_AIRCRAFT, 'AircraftLoaded');
      this.requestTitle();
    }
    this.updateLive();
  }

  setPaused(paused) {
    if (paused === this.state.paused) return;
    log.info(paused ? 'paused' : 'unpaused');
    this.set({ paused });
    this.updateLive();
  }

  // liveSince: when the flight last became running and unpaused. The injector will wait on this.
  updateLive() {
    const live = this.state.inFlight && !this.state.paused;
    if (live && !this.state.liveSince) this.set({ liveSince: Date.now() });
    if (!live && this.state.liveSince) this.set({ liveSince: null });
  }

  onDisconnect(why) {
    if (!this.state.connected) return;
    log.info(`disconnected (${why})`);
    this.handle = null;
    this.values.detach();
    this.dataRequested = 0;
    this.ap = null;
    this.set({ connected: false, inFlight: false, paused: false, liveSince: null });
    setTimeout(() => this.connect(), RETRY_MS);
  }

  set(patch) {
    Object.assign(this.state, patch);
    this.emit('status');
  }

  status() {
    const { connected, inFlight, paused, aircraft, title, liveSince } = this.state;
    return {
      connected,
      inFlight,
      paused,
      aircraft,
      title,
      liveForSec: liveSince ? Math.floor((Date.now() - liveSince) / 1000) : 0,
      // Speeds the sim does not provide, from the aircraft profile (null: client estimates).
      speeds: aircraftProfile(aircraft),
    };
  }

  close() {
    this.stopped = true;
    try {
      this.handle?.close();
    } catch {}
  }
}

// "SimObjects\Airplanes\asobo_c172sp_g1000\...\aircraft.CFG" -> "asobo_c172sp_g1000"
function shortAircraft(path) {
  const parts = String(path).split(/[\\/]/).filter(Boolean);
  const i = parts.findIndex((p) => p.toLowerCase() === 'airplanes' || p.toLowerCase() === 'rotorcraft');
  return i >= 0 && parts[i + 1] ? parts[i + 1] : parts.at(-3) ?? String(path);
}
