// Writes component-drawn.json: every component that comes with CockpitCast as a screen gets it (fields filled in,
// ready-made parts and colour names turned into simple parts). The display app's tests draw these, and
// components.test.mjs fails when they are out of date. After a change of defaults/components.json or public/kit.js:
//   node test/component-drawn.mjs
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import '../src/components.mjs';

export const FILE = fileURLToPath(new URL('component-drawn.json', import.meta.url));
export const drawn = () => {
  const { components } = JSON.parse(fs.readFileSync(new URL('../defaults/components.json', import.meta.url)));
  return `{\n${components.map((c) => `${JSON.stringify(c.id)}: ${JSON.stringify(globalThis.CockpitComponents.resolve(c))}`).join(',\n')}\n}\n`;
};
if (process.argv[1] === fileURLToPath(import.meta.url)) fs.writeFileSync(FILE, drawn());
