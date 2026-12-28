// Flights, values and key events in the running sim, without the mouse: also while the PC is locked. For checks by hand.
//   node flight.mjs titles [part]            the aircraft this sim has
//   node flight.mjs fly "<title>" [options]  loads it in the air and starts the flight; options:
//        --at 47.45,-122.31  --heading 16 (true)  --feet 7500  --knots 120  --ground (stands there, parking brake set)
//        --nav1 109.90  --obs1 251
//   node flight.mjs read "NAME|unit;NAME:1|unit"   what the sim says now
//   node flight.mjs event NAME [value]       one key event (AP_MASTER, HEADING_BUG_SET 251, ...)
// The sim must be past its first page (Start-Sim in sim.ps1). An aircraft that you do not own is not loaded.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sc from '../../host/node_modules/node-simconnect/dist/index.js';
import { evaluate } from './page.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const [what, name, ...rest] = process.argv.slice(2);
const opt = (key, otherwise) => (rest.includes(`--${key}`) ? rest[rest.indexOf(`--${key}`) + 1] : otherwise);
const USER = sc.SimConnectConstants.OBJECT_ID_USER;

/// 51.5 -> N51° 30' 0.0000" (the degree sign as one byte: the file is Latin-1)
function degrees(v, plus, minus) {
  const a = Math.abs(v), d = Math.floor(a), m = Math.floor((a - d) * 60);
  return `${v < 0 ? minus : plus}${d}\xB0 ${m}' ${(((a - d) * 60 - m) * 60).toFixed(4)}"`;
}

/// The sim's own last free flight (read only) with another aircraft and place; what belongs to the old aircraft is left out.
function flightFile(title) {
  const last = path.join(process.env.APPDATA, 'Microsoft Flight Simulator 2024', 'MISSIONS', 'Custom', 'CustomFlight', 'CustomFlight.FLT');
  const old = /^\[(CabinService|WEAR|Engine Param|Propeller|HYDRAULICS|Fuel|PNEUMATIC|LocalVars|InteractivePoints|Loading|Covers|Payload|Copilot|Systems|Controls|Avionics|Departure|Sim\.0|SimVars)/i;
  const [lat, lon] = opt('at', '47.45,-122.31').split(',').map(Number), ground = rest.includes('--ground');
  const engine = (n) => `[Engine Parameters.${n}.0]\nThrottleLeverPct=${ground ? 0 : 0.7}\nPropellerLeverPct=1\nMixtureLeverPct=1\nPct Engine RPM=0.8\nLeftMagneto=True\nRightMagneto=True\nGeneratorSwitch=True\nFuelPumpSwitch=True\nFuelValveOpen=True\nEngineMasterSwitch=True`;
  return [
    ...fs.readFileSync(last, 'latin1').replace(/\r/g, '').split(/\n(?=\[)/).map((s) => s.trim()).filter((s) => s && !old.test(s)).map((s) => s.replace(/FirstFlightState=.*/, 'FirstFlightState=FREEFLIGHT')),
    `[Sim.0]\nSim=${title}\nPilot=Default\nCopilot=Default\nTailNumber=TEST`,
    `[SimVars.0]\nLatitude=${degrees(lat, 'N', 'S')}\nLongitude=${degrees(lon, 'E', 'W')}\nAltitude=+${String(opt('feet', 7500)).padStart(6, '0')}.00\nPitch=0\nBank=0\nHeading=${opt('heading', 16)}\nPVelBodyAxis=0\nBVelBodyAxis=0\nHVelBodyAxis=0\nXVelBodyAxis=0\nYVelBodyAxis=0\nZVelBodyAxis=${ground ? 0 : (opt('knots', 120) * 1.68781).toFixed(1)}\nSimOnGround=${ground ? 'True' : 'False'}\nOnPlatformHeight=-9999999999`,
    ...[1, 2, 3, 4].map(engine),
    '[Systems.0]\nBatterySwitch=True',
    `[Controls.0]\nFlapsHandle=000.00\nParkingBrake=${ground ? 100 : 0}.00`,
    `[Avionics.0]\nNav1Active=${opt('nav1', '116.80')}\nOBS1=${opt('obs1', 20)}\nAvionicsSwitch=True`,
  ].join('\n\n').replace(/\n/g, '\r\n') + '\r\n';
}

/// Presses the button of the page that a loaded flight waits at; false: that page is not there (any more).
const READY = `(function () {
  var e = [].slice.call(document.body.querySelectorAll('*')).filter(function (e) { return /ready to fly/i.test(e.textContent); }).pop();
  if (!e) return false;
  for (var i = 0; e && i < 6; i++, e = e.parentElement) ['mousedown', 'mouseup', 'click'].forEach(function (t) { e.dispatchEvent(new MouseEvent(t, { bubbles: true })); });
  return true;
})()`;

const { handle } = await sc.open('CockpitCast test', sc.Protocol.SunRise);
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
  let seen = false, gone = false, now = {};
  for (let i = 0; i < 45 && !gone; i++) {
    await wait(1500);
    const there = await evaluate('mainUi', READY).catch(() => null);
    if (there) seen = true; else if (seen && there === false) gone = true;
  }
  handle.on('simObjectData', (d) => (now = { title: d.data.readString256().trim(), at: [d.data.readFloat64(), d.data.readFloat64()].join(), time: d.data.readFloat64() }));
  handle.addToDataDefinition(1, 'TITLE', null, sc.SimConnectDataType.STRING256);
  for (const [v, unit] of [['PLANE LATITUDE', 'degrees'], ['PLANE LONGITUDE', 'degrees'], ['SIMULATION TIME', 'seconds']]) handle.addToDataDefinition(1, v, unit, sc.SimConnectDataType.FLOAT64);
  const look = async () => { handle.requestDataOnSimObject(1, 1, USER, sc.SimConnectPeriod.ONCE); await wait(1000); return now; };
  const first = await look(), then = await look();
  const runs = rest.includes('--ground') ? then.time > first.time : then.at !== first.at;
  const ok = gone && runs && then.title === name;
  console.log(ok ? `${name}: the flight runs` : `it does not fly: the aircraft is "${then.title}" (is the title right, do you own it?), "Ready to fly" ${!seen ? 'never came' : gone ? 'was pressed' : 'stays'}, the aircraft ${runs ? 'moves' : 'stands still'}`);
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
} else if (what === 'event') {
  handle.mapClientEventToSimEvent(1, name);
  handle.transmitClientEvent(USER, 1, Number(rest[0] ?? 0), 1, sc.EventFlag.EVENT_FLAG_GROUPID_IS_PRIORITY);
  await wait(500);
} else console.error('usage: node flight.mjs titles [part] | fly "<title>" [options] | read "NAME|unit;..." | event NAME [value]');
process.exit();
