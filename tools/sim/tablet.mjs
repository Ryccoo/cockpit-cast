// A tablet's browser (headless Chrome with touch) on CockpitCast's /view page, checked in the sim's own page.
//   node tablet.mjs <display>|layout:<id> <sim page> <action ...> [--base http://localhost:8800] [--save <prefix>]
// Actions, in order:
//   tap:<button name>     a button of a Garmin touch controller, by its name (node page.mjs buttons <page>)
//   at:<x>,<y>            a tap at a place from 0 to 1
//   drag:<x>,<y>,<x>,<y>  a finger that moves
//   two                   a tap with two fingers: opens the menu and must press nothing
//   bar                   the same, the first finger on the black bar beside the picture
//   three                 a tap with three fingers: nothing
//   pinch:<x>,<y>,<k>     two fingers around a place, moved k times as far apart (0.5: together): zooms, no menu
//   wheel:<x>,<y>,<n>     the mouse wheel there, n notches (more than 0: away from the person)
//   close                 closes the menu
// --base http://<this PC's address>:8800 is another device, which has no permission yet: its touches are refused.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import WebSocket from '../../host/node_modules/ws/wrapper.mjs';
import { buttons } from './page.mjs';

const { values: o, positionals: [display, page, ...actions] } = parseArgs({
  allowPositionals: true,
  options: { base: { type: 'string', default: 'http://localhost:8800' }, save: { type: 'string' } },
});
if (!page) throw new Error('usage: node tablet.mjs <display> <sim page> <action ...>');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe', PORT = 8897;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpitcast-tablet-'));
const chrome = spawn(CHROME, ['--headless=new', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--window-size=1100,1000', `${o.base}/view?screen=1`], { stdio: 'ignore' });
let ws;
try {
  await wait(4000);
  const tab = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((x) => x.type === 'page' && x.url.includes('/view'));
  ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r) => ws.on('open', r));
  let id = 0;
  const pending = new Map();
  ws.on('message', (d) => { const m = JSON.parse(d); pending.get(m.id)?.(m.result ?? m); pending.delete(m.id); });
  const cmd = (method, params = {}) => new Promise((r) => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const run = async (expression) => (await cmd('Runtime.evaluate', { expression, returnByValue: true })).result?.value;
  const shot = async (name) => o.save && fs.writeFileSync(`${o.save}-${name}.png`, Buffer.from((await cmd('Page.captureScreenshot')).data, 'base64'));
  await cmd('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  // Shows it in this page only: the user's screens are not changed. A layout that does not exist: a page that waits.
  await run(`screens = [{ id: 't', name: 't', show: ${JSON.stringify(display.startsWith('layout:') ? { kind: 'layout', id: display.slice(7) } : { kind: 'display', id: display })} }]; screenId = 't'; render(); 1`);
  await wait(5000);
  const g = JSON.parse(await run(`(() => { const c = (items[0]?.canvas ?? document.documentElement).getBoundingClientRect(), v = document.querySelector('video');
    return JSON.stringify({ l: c.left, t: c.top, w: c.width, h: c.height, vw: v?.videoWidth || 1280, vh: v?.videoHeight || 768, takesTouch: touchIds.has(${JSON.stringify(display)}), pressesAllowed: canPress() }); })()`));
  console.log(`picture ${g.vw}x${g.vh}, takes touches: ${g.takesTouch}, presses allowed: ${g.pressesAllowed}`);
  const k = Math.min(g.w / g.vw, g.h / g.vh);
  const at = (x, y) => ({ x: g.l + (g.w - g.vw * k) / 2 + x * g.vw * k, y: g.t + (g.h - g.vh * k) / 2 + y * g.vh * k });
  const touch = (type, points) => cmd('Input.dispatchTouchEvent', { type, touchPoints: points });
  const names = async () => (await buttons(page).catch(() => [])).map((b) => b.name).join(', ');
  const say = async (what) => console.log(`${what}: ${await names()} | note: ${await run(`(() => { const t = document.getElementById('toast'); return t.className ? t.textContent : '-'; })()`)} | menu: ${await run(`document.getElementById('panel').className || '-'`)}`);
  const tap = async (p) => { await touch('touchStart', [p]); await wait(80); await touch('touchEnd', []); await wait(1500); };
  await say('before');
  for (const [i, action] of actions.entries()) {
    const [kind, ...rest] = action.split(':'), arg = rest.join(':'), n = arg.split(',').map(Number);
    if (kind === 'tap') {
      const b = (await buttons(page)).find((q) => q.name.startsWith(arg));
      if (!b) { console.log(`${action}: no such button`); continue; }
      await tap(at(b.x, b.y));
    } else if (kind === 'at') await tap(at(n[0], n[1]));
    else if (kind === 'drag') {
      await touch('touchStart', [at(n[0], n[1])]);
      for (let s = 1; s <= 15; s++) { await touch('touchMove', [at(n[0] + ((n[2] - n[0]) * s) / 15, n[1] + ((n[3] - n[1]) * s) / 15)]); await wait(30); }
      await touch('touchEnd', []);
      await wait(1500);
    } else if (['two', 'bar', 'three'].includes(kind)) {
      const p = at(0.3, 0.64), down = [kind === 'bar' ? { x: g.l + g.w / 2, y: g.t + 5, id: 1 } : { ...p, id: 1 }, { x: p.x + 80, y: p.y, id: 2 }, { x: p.x + 160, y: p.y, id: 3 }];
      for (let n = 1; n <= (kind === 'three' ? 3 : 2); n++) { await touch('touchStart', down.slice(0, n)); await wait(60); }
      await touch('touchEnd', []);
      await wait(1000);
    } else if (kind === 'pinch') {
      const p = at(n[0], n[1]), pair = (d) => [{ x: p.x - d / 2, y: p.y, id: 1 }, { x: p.x + d / 2, y: p.y, id: 2 }], from = n[2] > 1 ? 100 : 300;
      await touch('touchStart', pair(from).slice(0, 1));
      await wait(40);
      await touch('touchStart', pair(from));
      for (let s = 1; s <= 15; s++) { await touch('touchMove', pair(from * n[2] ** (s / 15))); await wait(30); }
      await touch('touchEnd', []);
      await wait(1500);
    } else if (kind === 'wheel') {
      for (let s = 0; s < Math.abs(n[2]); s++) { await cmd('Input.dispatchMouseEvent', { type: 'mouseWheel', ...at(n[0], n[1]), deltaX: 0, deltaY: n[2] > 0 ? -100 : 100 }); await wait(60); }
      await wait(1500);
    } else if (kind === 'close') await run(`document.getElementById('panel').className = ''`);
    else throw new Error(`unknown action ${action}`);
    await say(action);
    await shot(i + 1);
  }
} finally {
  ws?.close();
  chrome.kill();
  await wait(1000);
  try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch {} // Chrome may hold it a moment longer; it is in the temp folder
}
