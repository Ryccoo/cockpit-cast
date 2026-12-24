// Looks into the sim's own HTML pages through its debugger (port 19999, open while MSFS runs).
//   node page.mjs list                      the titles of all pages (each display is one)
//   node page.mjs eval <page> <expression>  runs JavaScript in the page whose title or address holds <page>
//   node page.mjs buttons <page>            the names of the touch buttons it shows (Garmin touch controllers)
//   node page.mjs button <page> <name>      where that button is, as "x y" from 0 to 1
// For checks only: read with it. Press things through CockpitCast, or the test proves nothing.
import WebSocket from '../../host/node_modules/ws/wrapper.mjs';
import { fileURLToPath } from 'node:url';

const DEBUGGER = 'http://127.0.0.1:19999';

export const pages = async () => (await fetch(`${DEBUGGER}/pagelist.json`)).json();

export async function evaluate(part, expression) {
  const page = (await pages()).find((p) => JSON.stringify(p).includes(part));
  if (!page) throw new Error(`the sim has no page "${part}" (is the flight loaded?)`);
  const ws = new WebSocket(page.webSocketDebuggerUrl ?? `${DEBUGGER.replace('http', 'ws')}/devtools/page/${page.id ?? page.inspectorUrl?.match(/page=(\d+)/)?.[1]}`);
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no answer from "${part}"`)), 8000);
      ws.on('error', reject);
      ws.on('open', () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } })));
      ws.on('message', (d) => {
        const m = JSON.parse(d);
        if (m.id !== 1) return;
        clearTimeout(timer);
        const r = m.result ?? m;
        if (r.wasThrown || r.exceptionDetails) reject(new Error(r.result?.description ?? 'the expression failed'));
        else resolve(r.result?.value);
      });
    });
  } finally {
    ws.close();
  }
}

/// The buttons on a touch controller: [{ name, x, y }], places from 0 to 1.
export async function buttons(part) {
  const list = JSON.parse(await evaluate(part, `JSON.stringify([].map.call(document.querySelectorAll('.touch-button'), function (e) {
    var r = e.getBoundingClientRect();
    return { name: e.textContent.trim().slice(0, 18).replace(/\\n/g, ' '), x: (r.left + r.width / 2) / innerWidth, y: (r.top + r.height / 2) / innerHeight, w: r.width };
  }))`));
  return list.filter((b) => b.name && b.w > 0 && b.y < 1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [what, part, arg] = process.argv.slice(2);
  try {
    if (what === 'list') for (const p of await pages()) console.log(p.title);
    else if (what === 'eval') console.log(await evaluate(part, arg));
    else if (what === 'buttons') console.log((await buttons(part)).map((b) => b.name).join(', '));
    else if (what === 'button') {
      const b = (await buttons(part)).find((q) => q.name.startsWith(arg));
      if (!b) throw new Error(`no button "${arg}"`);
      console.log(b.x, b.y);
    } else throw new Error('usage: node page.mjs list | eval <page> <expression> | buttons <page> | button <page> <name>');
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
