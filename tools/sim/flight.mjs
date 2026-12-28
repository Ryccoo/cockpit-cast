// Flights, values and key events in the running sim, without the mouse: also while the PC is locked. For checks by hand.
//   node flight.mjs titles [part]            the aircraft this sim has
//   node flight.mjs fly "<title>" [options]  loads it in the air and starts the flight; options:
//        --at 47.45,-122.31  --heading 16 (true)  --feet 7500  --knots 120  --ground (stands there, parking brake set)
//        --nav1 109.90  --obs1 251     (a place south of the equator: --at=-33.95,151.18)
//   node flight.mjs read "NAME|unit;NAME:1|unit"   what the sim says now
//   node flight.mjs event NAME [value]       one key event (AP_MASTER, HEADING_BUG_SET 251, ...)
// The sim must be past its first page (Start-Sim in sim.ps1). fly takes the place of the flight that runs. An aircraft
// that you do not own is not loaded.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import sc from '../../host/node_modules/node-simconnect/dist/index.js';
import { evaluate } from './page.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (why) => { console.error(why); process.exit(1); };
const [what, name, ...rest] = process.argv.slice(2);
if (!['titles', 'fly', 'read', 'event'].includes(what) || (what !== 'titles' && !name)) fail('usage: node flight.mjs titles [part] | fly "<title>" [options] | read "NAME|unit;..." | event NAME [value]');
if (what === 'event' && !Number.isInteger(Number(rest[0] ?? 0))) fail(`the value of an event is a whole number, not "${rest[0]}"`);

/// The options of fly. One that is not known is refused: a flight in another place than asked looks like a result.
function options() {
  const text = (otherwise) => ({ type: 'string', default: otherwise });
  let o;
  try {
    o = parseArgs({ args: rest, options: { at: text('47.45,-122.31'), heading: text('16'), feet: text('7500'), knots: text('120'), nav1: text('116.80'), obs1: text('20'), ground: { type: 'boolean', default: false } } }).values;
  } catch (e) { fail(e.message); }
  const at = o.at.split(',').map((v) => (v.trim() ? Number(v) : NaN));
  if (at.length !== 2 || !(Math.abs(at[0]) <= 90 && Math.abs(at[1]) <= 180)) fail(`--at is latitude,longitude in degrees without a space, not "${o.at}"`);
  for (const key of ['heading', 'feet', 'knots', 'nav1', 'obs1']) if (!Number.isFinite(Number(o[key]))) fail(`--${key} is a number, not "${o[key]}"`);
  return { ...o, at };
}
const opt = what === 'fly' ? options() : {};
const USER = sc.SimConnectConstants.OBJECT_ID_USER;

/// 51.5 -> N51° 30' 0.0000" (the degree sign as one byte: the file is Latin-1)
function degrees(v, plus, minus) {
  const a = Math.abs(v), d = Math.floor(a), m = Math.floor((a - d) * 60);
  return `${v < 0 ? minus : plus}${d}\xB0 ${m}' ${(((a - d) * 60 - m) * 60).toFixed(4)}"`;
}

/// The sim's own last free flight (read only) with another aircraft and place; what belongs to the old aircraft is left out.
function flightFile(title) {
  const last = path.join(process.env.APPDATA, 'Microsoft Flight Simulator 2024', 'MISSIONS', 'Custom', 'CustomFlight', 'CustomFlight.FLT');
  if (!fs.existsSync(last)) fail('The sim has no last free flight to start from. Make one free flight in it first (Start-Flight in sim.ps1).');
  const old = /^\[(CabinService|WEAR|Engine Param|Propeller|HYDRAULICS|Fuel|PNEUMATIC|LocalVars|InteractivePoints|Loading|Covers|Payload|Copilot|Systems|Controls|Avionics|Departure|Sim\.0|SimVars)/i;
  const [lat, lon] = opt.at, { ground } = opt;
  const engine = (n) => `[Engine Parameters.${n}.0]\nThrottleLeverPct=${ground ? 0 : 0.7}\nPropellerLeverPct=1\nMixtureLeverPct=1\nPct Engine RPM=0.8\nLeftMagneto=True\nRightMagneto=True\nGeneratorSwitch=True\nFuelPumpSwitch=True\nFuelValveOpen=True\nEngineMasterSwitch=True`;
  return [
    ...fs.readFileSync(last, 'latin1').replace(/\r/g, '').split(/\n(?=\[)/).map((s) => s.trim()).filter((s) => s && !old.test(s)).map((s) => s.replace(/FirstFlightState=.*/, 'FirstFlightState=FREEFLIGHT')),
    `[Sim.0]\nSim=${title}\nPilot=Default\nCopilot=Default\nTailNumber=TEST`,
    `[SimVars.0]\nLatitude=${degrees(lat, 'N', 'S')}\nLongitude=${degrees(lon, 'E', 'W')}\nAltitude=+${String(Math.round(opt.feet)).padStart(6, '0')}.00\nPitch=0\nBank=0\nHeading=${opt.heading}\nPVelBodyAxis=0\nBVelBodyAxis=0\nHVelBodyAxis=0\nXVelBodyAxis=0\nYVelBodyAxis=0\nZVelBodyAxis=${ground ? 0 : (opt.knots * 1.68781).toFixed(1)}\nSimOnGround=${ground ? 'True' : 'False'}\nOnPlatformHeight=-9999999999`,
    ...[1, 2, 3, 4].map(engine),
    '[Systems.0]\nBatterySwitch=True',
    `[Controls.0]\nFlapsHandle=000.00\nParkingBrake=${ground ? 100 : 0}.00`,
    `[Avionics.0]\nNav1Active=${opt.nav1}\nOBS1=${opt.obs1}\nAvionicsSwitch=True`,
  ].join('\n\n').replace(/\n/g, '\r\n') + '\r\n';
}

/// Presses the button of the page that a loaded flight waits at; false: that page is not there (any more).
const READY = `(function () {
  var e = [].slice.call(document.body.querySelectorAll('*')).filter(function (e) { return /ready to fly/i.test(e.textContent); }).pop();
  if (!e) return false;
  for (var i = 0; e && i < 6; i++, e = e.parentElement) ['mousedown', 'mouseup', 'click'].forEach(function (t) { e.dispatchEvent(new MouseEvent(t, { bubbles: true })); });
  return true;
})()`;

const { handle } = await sc.open('CockpitCast test', sc.Protocol.SunRise).catch(() => fail('The sim does not answer. Does it run (Start-Sim in sim.ps1)?'));
if (what === 'titles') {
  const all = new Set();
  handle.on('enumerateSimobjectAndLiveryList', (r) => r.simobjectLiveries.forEach((a) => all.add(a.aircraftTitle)));
  handle.enumerateSimObjectsAndLiveries(1, sc.SimObjectType.AIRCRAFT);
  await wait(4000);
  console.log([...all].filter((t) => !/Passive/.test(t) && t.toLowerCase().includes((name ?? '').toLowerCase())).sort().join('\n'));
} else if (what === 'fly') {
  const file = path.join(os.tmpdir(), 'cockpitcast-sim-test', 'flight.FLT');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, flightFile(name), 'latin1');
  handle.flightLoad(file);
  // A press can come too early for the page: press until the page is gone. The proof is an aircraft that moves (on the
  // ground: a clock that runs), of the right name.
  let seen = false, gone = false, now = null;
  for (let i = 0; i < 45 && !gone; i++) {
    await wait(1500);
    const there = await evaluate('mainUi', READY).catch(() => null);
    if (there) seen = true; else if (seen && there === false) gone = true;
  }
  handle.on('simObjectData', (d) => (now = { title: d.data.readString256().trim(), at: [d.data.readFloat64(), d.data.readFloat64()], time: d.data.readFloat64() }));
  handle.addToDataDefinition(1, 'TITLE', null, sc.SimConnectDataType.STRING256);
  for (const [v, unit] of [['PLANE LATITUDE', 'degrees'], ['PLANE LONGITUDE', 'degrees'], ['SIMULATION TIME', 'seconds']]) handle.addToDataDefinition(1, v, unit, sc.SimConnectDataType.FLOAT64);
  const look = async () => {
    now = null;
    handle.requestDataOnSimObject(1, 1, USER, sc.SimConnectPeriod.ONCE);
    for (let i = 0; i < 20 && !now; i++) await wait(250);
    return now ?? fail('The sim does not say where the aircraft is.');
  };
  const first = await look();
  await wait(1000);
  const then = await look(), place = then.at.map((v) => v.toFixed(3)).join(',');
  const runs = opt.ground ? then.time > first.time : then.at.join() !== first.at.join();
  const there = then.at.every((v, i) => Math.abs(v - opt.at[i]) < 0.1);
  const ok = gone && runs && there && then.title === name;
  console.log(ok ? `${name}: the flight runs, at ${place}` : `it does not fly: the aircraft is "${then.title}" (is the title right, do you own it?), "Ready to fly" ${!seen ? 'never came' : gone ? 'was pressed' : 'stays'}, the aircraft ${runs ? 'moves' : 'stands still'}, at ${place}`);
  if (!ok) process.exitCode = 1;
} else if (what === 'read') {
  const list = name.split(';').map((v) => v.split('|')), told = list.map(() => '-'), asked = new Map();
  handle.on('exception', (e) => { if (asked.has(e.sendId)) told[asked.get(e.sendId)] = 'the sim does not know it'; });
  handle.on('simObjectData', (d) => (told[d.requestID - 1] = Math.round(d.data.readFloat64() * 1000) / 1000));
  list.forEach(([v, unit = 'number'], i) => { // each alone: one that is not known would move the others
    asked.set(handle.addToDataDefinition(i + 1, v, unit, sc.SimConnectDataType.FLOAT64), i);
    handle.requestDataOnSimObject(i + 1, i + 1, USER, sc.SimConnectPeriod.SECOND);
  });
  await wait(2500);
  list.forEach(([v], i) => console.log(`${v} = ${told[i]}`));
} else {
  let unknown = false;
  handle.on('exception', () => (unknown = true));
  handle.mapClientEventToSimEvent(1, name);
  handle.transmitClientEvent(USER, 1, Number(rest[0] ?? 0) >>> 0, 1, sc.EventFlag.EVENT_FLAG_GROUPID_IS_PRIORITY); // (>>> 0: below 0 too)
  await wait(500);
  if (unknown) fail(`The sim does not take the event ${name}${rest[0] === undefined ? '' : ` ${rest[0]}`}.`);
}
process.exit();
