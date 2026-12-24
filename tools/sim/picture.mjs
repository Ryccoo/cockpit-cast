// Watches a display like a device does and says what arrives; can also touch it.
//   node picture.mjs <display> [--seconds 5] [--as local|editor|app] [--pop-out on|off] [--save <prefix>] [x,y ...]
// --as: what it says it is (default local, a screen on the sim PC). The EFB is only popped out for local and app.
// --pop-out changes the setting "Pop out the EFB automatically" of the running host: put it back afterwards.
// x,y (0 to 1): places to tap, one after the other. --save writes <prefix>-0.jpg, then one picture after each tap.
import WebSocket from '../../host/node_modules/ws/wrapper.mjs';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';

const { values: o, positionals: [display, ...taps] } = parseArgs({
  allowPositionals: true,
  options: { seconds: { type: 'string', default: '5' }, as: { type: 'string', default: 'local' }, 'pop-out': { type: 'string' }, save: { type: 'string' }, host: { type: 'string', default: '127.0.0.1:8800' } },
});
if (!display) throw new Error('which display? (node page.mjs list, or CockpitCast > Status)');
const HELLO = { local: { client: 'Sim test', role: 'local' }, editor: { client: 'Layout editor' }, app: { client: 'Sim test' } }[o.as];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function size(jpeg) {
  let i = 2;
  while (jpeg[i + 1] !== 0xc0) i += 2 + jpeg.readUInt16BE(i + 2);
  return `${jpeg.readUInt16BE(i + 7)}x${jpeg.readUInt16BE(i + 5)}`;
}

const ws = new WebSocket(`ws://${o.host}/ws`), runs = [], t0 = Date.now();
let jpeg = null;
ws.on('message', (d, binary) => {
  if (!binary) {
    const m = JSON.parse(d);
    if (/refused|error/i.test(m.type)) console.log(m);
    return;
  }
  const n = d.readUInt8(20);
  if (d.subarray(21, 21 + n).toString() !== display) return;
  jpeg = d.subarray(21 + n);
  const s = size(jpeg), at = Date.now() - t0;
  if (runs.at(-1)?.s !== s) runs.push({ s, at, n: 0, different: new Set() });
  const r = runs.at(-1);
  r.n++;
  r.end = at;
  r.different.add(createHash('md5').update(jpeg).digest('hex'));
});
await new Promise((resolve, reject) => ws.on('open', resolve).on('error', reject));
const send = (m) => ws.send(JSON.stringify(m));
const save = (i) => o.save && jpeg && fs.writeFileSync(`${o.save}-${i}.jpg`, jpeg);
send({ type: 'hello', protocol: 1, ...HELLO });
if (o['pop-out']) send({ type: 'setEfbPopOut', on: o['pop-out'] === 'on' });
send({ type: 'subscribe', display, maxFps: 30 });
await wait(o.seconds * 1000);
if (!runs.length) console.log('no picture (a still display sends one only when it changes; the cockpit must be in view)');
for (const r of runs) console.log(`${r.s} from ${(r.at / 1000).toFixed(1)} s: ${r.n} pictures, ${r.different.size} different, ${(r.n / Math.max(1, (r.end - r.at) / 1000)).toFixed(1)}/s`);
save(0);
for (const [i, place] of taps.entries()) {
  const [x, y] = place.split(',').map(Number);
  send({ type: 'pointer', display, kind: 'down', x, y });
  await wait(120);
  send({ type: 'pointer', display, kind: 'up', x, y });
  await wait(2500);
  save(i + 1);
}
ws.close();
