// Shows a display on a monitor of this PC (the native viewer), then puts the user's screens back.
//   node local-screen.mjs on <display> [monitor, from 0]
//   node local-screen.mjs off
// "on" keeps the user's screens in the temp folder first; "off" restores them. Always run "off".
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from '../../host/node_modules/ws/wrapper.mjs';

const [mode, display, monitor = '0'] = process.argv.slice(2);
const KEPT = path.join(os.tmpdir(), 'cockpitcast-screens-before-test.json');
if (mode === 'on' ? !display : mode !== 'off') throw new Error('usage: node local-screen.mjs on <display> [monitor] | off');
const ws = new WebSocket('ws://127.0.0.1:8800/ws');
let failed = false, now;
const known = new Promise((r) => (now = r)); // the screens as the host has them, also when none were ever saved
ws.on('message', (d, binary) => {
  if (binary) return;
  const m = JSON.parse(d);
  if (m.type === 'screens') now({ held: m.held, mine: { screens: m.screens, aircraft: m.perAircraft } });
  if (m.type !== 'error') return;
  failed = true;
  console.error(String(d));
});
await new Promise((resolve, reject) => ws.on('open', resolve).on('error', reject));
if (mode === 'on' && !fs.existsSync(KEPT)) {
  const { held, mine } = await known;
  if (held) throw new Error('CockpitCast cannot read your screens now (another program is using screens.json) and shows the default ones: try again later');
  const { localScreens } = await (await fetch('http://127.0.0.1:8800/api/status')).json();
  fs.writeFileSync(KEPT, JSON.stringify({ ...mine, on: localScreens.enabled === true }));
}
if (!fs.existsSync(KEPT)) throw new Error('nothing to restore');
const { screens, aircraft, on } = JSON.parse(fs.readFileSync(KEPT, 'utf8'));
const send = (m) => ws.send(JSON.stringify(m));
send({ type: 'hello', client: 'Sim test', role: 'local', protocol: 1 });
send({
  type: 'setScreens',
  aircraft,
  screens: mode === 'off' ? screens : [...screens.slice(0, 15).map((s) => ({ ...s, local: null })), { id: 'simtest', name: 'Sim test', glass: display, steam: null, local: { monitor: Number(monitor), area: 'full', fit: 'contain' } }],
});
send({ type: 'setLocalScreens', on: mode === 'on' || on });
await new Promise((r) => setTimeout(r, 1000));
ws.close();
if (mode === 'off' && !failed) fs.rmSync(KEPT);
if (failed) process.exitCode = 1;
else console.log(mode === 'on' ? `${display} on monitor ${monitor}; run "off" afterwards` : 'the screens are as before');
